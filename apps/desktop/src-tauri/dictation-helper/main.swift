import AppKit

// 10db's dictation helper. It holds the microphone permission that 10db itself must not have, so it
// records only for the process at the other end of the socket named in its one argument, and only
// once that process has shown it is 10db. Anything else ends it with nothing written.

/// Any refusal or mismatch ends the helper at once.
func refuse() -> Never { exit(1) }

/// Exactly `count` bytes. The other end closing ends the helper.
func receive(_ count: Int, from socket: Int32) -> [UInt8] {
  var bytes = [UInt8](repeating: 0, count: count)
  var filled = 0
  while filled < count {
    let read = bytes.withUnsafeMutableBytes { recv(socket, $0.baseAddress! + filled, count - filled, 0) }
    if read > 0 { filled += read } else if read == 0 || errno != EINTR { exit(0) }
  }
  return bytes
}

func transmit(_ bytes: [UInt8], to socket: Int32) {
  var sent = 0
  while sent < bytes.count {
    let wrote = bytes.withUnsafeBytes { send(socket, $0.baseAddress! + sent, bytes.count - sent, 0) }
    if wrote > 0 { sent += wrote } else if errno != EINTR { exit(0) }
  }
}

func connected(to path: String) -> Int32 {
  var address = sockaddr_un()
  address.sun_family = sa_family_t(AF_UNIX)
  let name = Array(path.utf8)
  guard name.count < MemoryLayout.size(ofValue: address.sun_path) else { refuse() }
  withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: name) }
  let socket = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
  let status = withUnsafePointer(to: &address) {
    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
      connect(socket, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
    }
  }
  guard socket >= 0, status == 0 else { refuse() }
  return socket
}

/// Returns the other end once it has shown twice over that it is 10db: its code is checked, it
/// sends back a fresh challenge, and it is then still the same program with nothing else said.
func handshake(on socket: Int32) -> Peer {
  _ = receive(1, from: socket)
  guard let trust = Trust.ofThisHelper(), let peer = Peer(of: socket), trust.accepts(peer)
  else { refuse() }
  var challenge = [UInt8](repeating: 0, count: 32)
  arc4random_buf(&challenge, challenge.count)
  transmit(challenge, to: socket)
  // The order of these three is what stops a process that becomes 10db after the first look.
  guard receive(challenge.count, from: socket) == challenge else { refuse() }
  guard peer.isStill(Peer(of: socket)) else { refuse() }
  var extra: UInt8 = 0
  guard recv(socket, &extra, 1, MSG_PEEK | MSG_DONTWAIT) == -1, errno == EAGAIN else { refuse() }
  return peer
}

/// What goes to 10db once it is known. Events come from several threads.
final class Wire: @unchecked Sendable {
  private let socket: Int32
  private let peer: Peer
  private let lock = NSLock()
  private var ended = false

  init(socket: Int32, peer: Peer) {
    self.socket = socket
    self.peer = peer
  }

  /// Ends the helper unless the other end is still the program that was checked.
  func confirm() {
    if !peer.isStill(Peer(of: socket)) { refuse() }
  }

  func answer(_ type: String) {
    lock.withLock { transmit(Array("{\"type\":\"\(type)\"}\n".utf8), to: socket) }
  }

  func send(_ event: DictationEvent) {
    lock.withLock {
      // Nothing follows the last event.
      if ended { return }
      switch event {
      case .words: confirm()
      case .done:
        confirm()
        ended = true
      case .failed: ended = true
      case .preparing, .listening, .level: break
      }
      guard let line = try? JSONEncoder().encode(event) else { refuse() }
      transmit(Array(line) + [10], to: socket)
    }
  }
}

/// What 10db asks for once it has its answer: `record` once, then `stop`.
@MainActor
final class Session {
  private struct Command: Decodable {
    enum Kind: String, Decodable { case record, stop }
    let type: Kind
  }

  /// A recording ends by itself after this long, as `stop` does.
  private static let longest: TimeInterval = 600

  private let wire: Wire
  private let locale: Locale
  private var stop: (() -> Void)?

  init(wire: Wire, locale: Locale) {
    self.wire = wire
    self.locale = locale
  }

  func obey(_ line: Data) {
    guard let command = try? JSONDecoder().decode(Command.self, from: line) else { refuse() }
    switch command.type {
    case .record: record()
    case .stop:
      guard let stop else {
        wire.send(.done(""))
        exit(0)
      }
      stop()
    }
  }

  private func record() {
    guard stop == nil, #available(macOS 26, *) else { refuse() }
    let recorder = Recorder(
      locale: locale, confirm: { [wire] in wire.confirm() }, send: { [wire] in wire.send($0) })
    stop = recorder.stop
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.longest) { recorder.stop() }
    Task {
      await recorder.run()
      exit(0)
    }
  }
}

/// Reads commands off the main thread, so that the other end closing ends the helper whatever is
/// running: an update waiting for 10db to quit never waits on this.
func readCommands(from socket: Int32, for session: Session) {
  Thread.detachNewThread {
    var pending = Data()
    var bytes = [UInt8](repeating: 0, count: 256)
    while true {
      let count = recv(socket, &bytes, bytes.count, 0)
      if count < 0 && errno == EINTR { continue }
      if count <= 0 { exit(0) }
      pending.append(contentsOf: bytes[0..<count])
      while let end = pending.firstIndex(of: 10) {
        let line = Data(pending[pending.startIndex..<end])
        pending.removeSubrange(pending.startIndex...end)
        DispatchQueue.main.async { MainActor.assumeIsolated { session.obey(line) } }
      }
    }
  }
}

/// The language to transcribe in, or nil where this Mac can't. Asks macOS for no permission.
func transcriptionLocale() async -> Locale? {
  guard #available(macOS 26, *) else { return nil }
  return await Recorder.locale()
}

// A write to a closed socket is an error to handle, not a signal that kills.
signal(SIGPIPE, SIG_IGN)
guard CommandLine.arguments.count == 2 else { refuse() }
let socket = connected(to: CommandLine.arguments[1])
let wire = Wire(socket: socket, peer: handshake(on: socket))

Task { @MainActor in
  guard let locale = await transcriptionLocale() else {
    wire.answer("unsupported")
    exit(0)
  }
  wire.answer("ready")
  readCommands(from: socket, for: Session(wire: wire, locale: locale))
}
NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.run()
