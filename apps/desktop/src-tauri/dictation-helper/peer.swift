import Foundation
import Security

/// Who is at the other end of the socket, as the kernel names it: the process that last used that
/// end, looked up each time it is asked. So one look is not enough: a process can say hello and then
/// run another program in its place.
struct Peer {
  private let token: audit_token_t

  init?(of socket: Int32) {
    var token = audit_token_t()
    var size = socklen_t(MemoryLayout<audit_token_t>.size)
    guard getsockopt(socket, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &size) == 0,
      size == socklen_t(MemoryLayout<audit_token_t>.size)
    else { return nil }
    self.token = token
  }

  /// The same process running the same program: the pid and its version, which `exec` changes.
  func isStill(_ other: Peer?) -> Bool {
    guard let other else { return false }
    // val.5 is the pid and val.7 the pid's version.
    return token.val.5 == other.token.val.5 && token.val.7 == other.token.val.7
  }

  fileprivate var audit: Data { withUnsafeBytes(of: token) { Data($0) } }
}

/// What the other end's code must be, taken from this helper's own signature.
struct Trust {
  /// The identifier of the builds that may be tested with no signing team, alone or with a suffix after a dot.
  private static let testBuilds = "app.10db.desktop.dictation.dev"

  /// Nil asks for a valid signature and nothing about whose.
  private let requirement: SecRequirement?

  /// Nil when nobody may be answered: no signing team outside a test build, or anything that fails.
  static func ofThisHelper() -> Trust? {
    var code: SecCode?
    var file: SecStaticCode?
    var information: CFDictionary?
    guard SecCodeCopySelf([], &code) == errSecSuccess, let code,
      SecCodeCopyStaticCode(code, [], &file) == errSecSuccess, let file,
      SecCodeCopySigningInformation(
        file, SecCSFlags(rawValue: kSecCSSigningInformation), &information) == errSecSuccess,
      let signature = information as? [String: Any],
      let identifier = signature[kSecCodeInfoIdentifier as String] as? String
    else { return nil }
    guard let team = signature[kSecCodeInfoTeamIdentifier as String] as? String else {
      let isTestBuild = identifier == testBuilds || identifier.hasPrefix(testBuilds + ".")
      return isTestBuild ? Trust(requirement: nil) : nil
    }
    // 10db itself, signed with a Developer ID certificate of this helper's team.
    let rule =
      "identifier \"app.10db.desktop\" and anchor apple generic"
      + " and certificate 1[field.1.2.840.113635.100.6.2.6] exists"
      + " and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"
      + " and certificate leaf[subject.OU] = \"\(team)\""
    var requirement: SecRequirement?
    guard SecRequirementCreateWithString(rule as CFString, [], &requirement) == errSecSuccess,
      let requirement
    else { return nil }
    return Trust(requirement: requirement)
  }

  /// Checks the code of the running process itself, never the file at its path.
  func accepts(_ peer: Peer) -> Bool {
    var code: SecCode?
    let attributes = [kSecGuestAttributeAudit as String: peer.audit] as CFDictionary
    guard SecCodeCopyGuestWithAttributes(nil, attributes, [], &code) == errSecSuccess, let code
    else { return false }
    return SecCodeCheckValidity(code, [], requirement) == errSecSuccess
  }
}
