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
    return try await heard.value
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
    guard let format, let input, source.sampleRate > 0, source.channelCount > 0,
      let converter = AVAudioConverter(from: source, to: format)
    else { throw Failed(code: .noMicrophone) }
    let tap = Self.tap(converter: converter, format: format, input: input, send: send)
    microphone.installTap(
      onBus: 0, bufferSize: AVAudioFrameCount(source.sampleRate / 10), format: source, block: tap)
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
        // With no input left, what was said so far is kept.
        do { try self.openMicrophone() } catch { self.stop() }
      }
    }
  }

  /// Runs on the audio thread, so it holds no state of the recorder's.
  private nonisolated static func tap(
    converter: AVAudioConverter, format: AVAudioFormat,
    input: AsyncStream<AnalyzerInput>.Continuation, send: @escaping @Sendable (DictationEvent) -> Void
  ) -> AVAudioNodeTapBlock {
    { buffer, _ in
      send(.level(level(of: buffer)))
      let ratio = format.sampleRate / buffer.format.sampleRate
      let room = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up)) + 64
      guard let converted = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: room) else { return }
      nonisolated(unsafe) var given = false
      nonisolated(unsafe) let source = buffer
      converter.convert(to: converted, error: nil) { _, status in
        status.pointee = given ? .noDataNow : .haveData
        defer { given = true }
        return given ? nil : source
      }
      if converted.frameLength > 0 { input.yield(AnalyzerInput(buffer: converted)) }
    }
  }

  /// Loudness from 0 (-50 dB and under) to 1.
  private nonisolated static func level(of buffer: AVAudioPCMBuffer) -> Double {
    guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
    var sum: Float = 0
    for index in 0..<Int(buffer.frameLength) { sum += samples[index] * samples[index] }
    let decibels = 10 * log10(Double(sum) / Double(buffer.frameLength) + 1e-10)
    return min(max((decibels + 50) / 50, 0), 1)
  }

  private nonisolated static func trimmed(_ text: String) -> String {
    text.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
