import AVFoundation
import Speech

/// What the helper tells the window. The last event of a recording is `done` or `failed`.
enum DictationEvent: Encodable, Sendable {
  enum Preparing: String, Encodable, Sendable { case permission, download }
  enum Failure: String, Encodable, Sendable {
    case denied, engine
    case noMicrophone = "no_microphone"
  }

  case preparing(Preparing)
  case listening
  case level(Double)
  case words(String)
  case done(String)
  case failed(Failure)

  private enum Key: String, CodingKey { case type, what, value, text, code }

  func encode(to encoder: any Encoder) throws {
    var fields = encoder.container(keyedBy: Key.self)
    switch self {
    case .preparing(let what):
      try fields.encode("preparing", forKey: .type)
      try fields.encode(what, forKey: .what)
    case .listening:
      try fields.encode("listening", forKey: .type)
    case .level(let value):
      try fields.encode("level", forKey: .type)
      try fields.encode(value, forKey: .value)
    case .words(let text):
      try fields.encode("words", forKey: .type)
      try fields.encode(text, forKey: .text)
    case .done(let text):
      try fields.encode("done", forKey: .type)
      try fields.encode(text, forKey: .text)
    case .failed(let code):
      try fields.encode("failed", forKey: .type)
      try fields.encode(code, forKey: .code)
    }
  }
}

/// One recording: the microphone into Apple's on-device transcriber. Nothing is written to disk.
@available(macOS 26, *)
@MainActor
final class Recorder {
  private struct Failed: Error { let code: DictationEvent.Failure }

  private let locale: Locale
  /// Ends the helper unless it still serves 10db; asked before the microphone opens.
  private let confirm: () -> Void
  private let send: @Sendable (DictationEvent) -> Void
  private let engine = AVAudioEngine()
  private var input: AsyncStream<AnalyzerInput>.Continuation?
  private var format: AVAudioFormat?
  private var stopAsked = false
  private var deviceChanges: Task<Void, Never>?
  private var isOpen = false
  private var lostMicrophone = false

  init(
    locale: Locale, confirm: @escaping () -> Void,
    send: @escaping @Sendable (DictationEvent) -> Void
  ) {
    self.locale = locale
    self.confirm = confirm
    self.send = send
  }

  /// The language this Mac can transcribe in, or nil where it can't.
  static func locale() async -> Locale? {
    guard SpeechTranscriber.isAvailable else { return nil }
    return await SpeechTranscriber.supportedLocale(equivalentTo: .current)
  }

  /// Records until `stop`, then sends the last event.
  func run() async {
    do {
      send(.done(try await transcribe()))
    } catch let failed as Failed {
      send(.failed(failed.code))
    } catch {
      send(.failed(.engine))
    }
  }

  /// Ends the recording and keeps its words.
  func stop() {
    stopAsked = true
    closeMicrophone()
    input?.finish()
  }

  private func transcribe() async throws -> String {
    confirm()
    try await allowMicrophone()
    let transcriber = SpeechTranscriber(
      locale: locale, transcriptionOptions: [],
      reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
    if let download = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
      send(.preparing(.download))
      try await download.downloadAndInstall()
    }
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
    else { throw Failed(code: .engine) }
    self.format = format

    let analyzer = SpeechAnalyzer(
      modules: [transcriber],
      options: .init(priority: .userInitiated, modelRetention: .whileInUse))
    try await analyzer.prepareToAnalyze(in: format)
    let (sound, input) = AsyncStream<AnalyzerInput>.makeStream()
    self.input = input
    let heard = Task { [send] in
      var settled = ""
      for try await result in transcriber.results {
        let text = String(result.text.characters)
        if result.isFinal { settled += text }
        send(.words(Self.trimmed(result.isFinal ? settled : settled + text)))
      }
      return Self.trimmed(settled)
    }
    if stopAsked { return "" }
    try openMicrophone()
    followDeviceChanges()
    send(.listening)
    // Returns when the sound ends, at `stop`; the words still being worked out settle after it.
    _ = try await analyzer.analyzeSequence(sound)
    try await analyzer.finalizeAndFinishThroughEndOfInput()
    let words = try await heard.value
    // The window has these words already and keeps them.
    if lostMicrophone { throw Failed(code: .noMicrophone) }
    return words
  }

  private func allowMicrophone() async throws {
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return
    case .notDetermined:
      send(.preparing(.permission))
      guard await AVCaptureDevice.requestAccess(for: .audio) else { throw Failed(code: .denied) }
    default: throw Failed(code: .denied)
    }
  }

  private func openMicrophone() throws {
    confirm()
    let microphone = engine.inputNode
    let source = microphone.outputFormat(forBus: 0)
    guard let format, let input, source.sampleRate > 0, source.channelCount > 0
    else { throw Failed(code: .noMicrophone) }
    // With no format named the tap takes the input's own; naming one that has just changed would crash.
    microphone.installTap(
      onBus: 0, bufferSize: AVAudioFrameCount(source.sampleRate / 10), format: nil,
      block: Self.tap(format: format, input: input, send: send))
    engine.prepare()
    do { try engine.start() } catch { throw Failed(code: .noMicrophone) }
    isOpen = true
  }

  private func closeMicrophone() {
    deviceChanges?.cancel()
    // Only an opened microphone has an input to close: asking for the input node reaches the device.
    guard isOpen else { return }
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
  }

  /// Headphones taken off mid-sentence change the input's format, so the tap is made again for the new one.
  private func followDeviceChanges() {
    deviceChanges = Task { [weak self, engine] in
      let changes = NotificationCenter.default.notifications(
        named: .AVAudioEngineConfigurationChange, object: engine)
      for await _ in changes.map({ _ in () }) {
        guard let self, !self.stopAsked else { return }
        self.engine.inputNode.removeTap(onBus: 0)
        do {
          try self.openMicrophone()
        } catch {
          self.lostMicrophone = true
          self.stop()
        }
      }
    }
  }

  /// Runs on the audio thread, so it holds no state of the recorder's.
  private nonisolated static func tap(
    format: AVAudioFormat, input: AsyncStream<AnalyzerInput>.Continuation,
    send: @escaping @Sendable (DictationEvent) -> Void
  ) -> AVAudioNodeTapBlock {
    nonisolated(unsafe) var converter: AVAudioConverter?
    return { buffer, _ in
      guard let sound = mono(buffer) else { return }
      send(.level(level(of: sound)))
      if converter?.inputFormat != sound.format {
        converter = AVAudioConverter(from: sound.format, to: format)
      }
      let ratio = format.sampleRate / sound.format.sampleRate
      let room = AVAudioFrameCount((Double(sound.frameLength) * ratio).rounded(.up)) + 64
      guard let converter,
        let converted = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: room)
      else { return }
      nonisolated(unsafe) var given = false
      nonisolated(unsafe) let source = sound
      converter.convert(to: converted, error: nil) { _, status in
        status.pointee = given ? .noDataNow : .haveData
        defer { given = true }
        return given ? nil : source
      }
      if converted.frameLength > 0 { input.yield(AnalyzerInput(buffer: converted)) }
    }
  }

  /// The average of every channel: a converter to one channel keeps only the first of two, and none
  /// of three or more, while an audio interface may have its microphone on any of them.
  private nonisolated static func mono(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    guard let channels = buffer.floatChannelData,
      let format = AVAudioFormat(
        standardFormatWithSampleRate: buffer.format.sampleRate, channels: 1),
      let sum = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: buffer.frameLength),
      let mixed = sum.floatChannelData?[0]
    else { return nil }
    sum.frameLength = buffer.frameLength
    let count = Int(buffer.format.channelCount)
    for index in 0..<Int(buffer.frameLength) {
      var sample: Float = 0
      for channel in 0..<count {
        sample += buffer.format.isInterleaved
          ? channels[0][index * buffer.stride + channel] : channels[channel][index]
      }
      mixed[index] = sample.isFinite ? sample / Float(count) : 0
    }
    return sum
  }

  /// Loudness from 0 (-70 dB and under) to 1 (-10 dB), which spans quiet rooms and close microphones.
  private nonisolated static func level(of buffer: AVAudioPCMBuffer) -> Double {
    guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
    var sum: Float = 0
    for index in 0..<Int(buffer.frameLength) { sum += samples[index] * samples[index] }
    let decibels = 10 * log10(Double(sum) / Double(buffer.frameLength) + 1e-10)
    return min(max((decibels + 70) / 60, 0), 1)
  }

  private nonisolated static func trimmed(_ text: String) -> String {
    text.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
