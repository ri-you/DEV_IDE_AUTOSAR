/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

import AppKit
import ApplicationServices
import Foundation

struct Request: Decodable {
    let action: String
    let pid: Int?
    let elementId: String?
    let text: String?
}

func attribute(_ element: AXUIElement, _ name: CFString) -> Any? {
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name, &result) == .success else { return nil }
    return result
}

func label(_ value: Any?) -> String {
    guard let value else { return "" }
    return String(describing: value).prefix(300).description
}

func children(_ element: AXUIElement) -> [AXUIElement] {
    attribute(element, kAXChildrenAttribute as CFString) as? [AXUIElement] ?? []
}

func windows(_ application: AXUIElement) -> [AXUIElement] {
    attribute(application, kAXWindowsAttribute as CFString) as? [AXUIElement] ?? []
}

func resolve(_ application: AXUIElement, _ id: String) throws -> AXUIElement {
    let parts = id.split(separator: "/").map(String.init)
    guard let first = parts.first, first.hasPrefix("w"), let index = Int(first.dropFirst()),
          windows(application).indices.contains(index) else { throw NSError(domain: "DesktopControl", code: 1, userInfo: [NSLocalizedDescriptionKey: "窗口已变化，请重新读取界面"]) }
    var element = windows(application)[index]
    for part in parts.dropFirst() {
        guard let childIndex = Int(part), children(element).indices.contains(childIndex) else { throw NSError(domain: "DesktopControl", code: 2, userInfo: [NSLocalizedDescriptionKey: "控件已变化，请重新读取界面"]) }
        element = children(element)[childIndex]
    }
    return element
}

func inspect(_ application: AXUIElement) -> [[String: Any]] {
    var count = 0
    func walk(_ element: AXUIElement, _ id: String, _ depth: Int) -> [String: Any] {
        count += 1
        var node: [String: Any] = ["id": id, "role": label(attribute(element, kAXRoleAttribute as CFString)), "name": label(attribute(element, kAXTitleAttribute as CFString)), "description": label(attribute(element, kAXDescriptionAttribute as CFString))]
        let value = label(attribute(element, kAXValueAttribute as CFString))
        if !value.isEmpty { node["value"] = value }
        if depth < 5 && count < 120 {
            node["children"] = children(element).enumerated().prefix(40).map { index, child in walk(child, "\(id)/\(index)", depth + 1) }
        }
        return node
    }
    return windows(application).enumerated().prefix(15).map { index, window in walk(window, "w\(index)", 0) }
}

func run(_ request: Request) throws -> Any {
    if request.action == "list" {
        return NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.map { app in
            ["pid": Int(app.processIdentifier), "name": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "", "active": app.isActive] as [String: Any]
        }
    }
    guard let pid = request.pid, pid > 0 else { throw NSError(domain: "DesktopControl", code: 3, userInfo: [NSLocalizedDescriptionKey: "请选择有效的进程 PID"]) }
    let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    guard AXIsProcessTrustedWithOptions(options) else { throw NSError(domain: "DesktopControl", code: 4, userInfo: [NSLocalizedDescriptionKey: "请在 macOS 系统设置 → 隐私与安全性 → 辅助功能中允许 Local Code Studio，然后重试"]) }
    let application = AXUIElementCreateApplication(pid_t(pid))
    if request.action == "inspect" { return inspect(application) }
    guard let id = request.elementId, !id.isEmpty else { throw NSError(domain: "DesktopControl", code: 5, userInfo: [NSLocalizedDescriptionKey: "请先读取界面并选择控件 ID"]) }
    let element = try resolve(application, id)
    if request.action == "press" {
        guard AXUIElementPerformAction(element, kAXPressAction as CFString) == .success else { throw NSError(domain: "DesktopControl", code: 6, userInfo: [NSLocalizedDescriptionKey: "该控件不支持按下操作"]) }
        return ["action": "press", "elementId": id, "name": label(attribute(element, kAXTitleAttribute as CFString))]
    }
    if request.action == "setValue" {
        guard let text = request.text, text.count <= 4000 else { throw NSError(domain: "DesktopControl", code: 7, userInfo: [NSLocalizedDescriptionKey: "输入文本不能超过 4000 字符"]) }
        guard AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, text as CFTypeRef) == .success else { throw NSError(domain: "DesktopControl", code: 8, userInfo: [NSLocalizedDescriptionKey: "该控件不支持设置文本"]) }
        return ["action": "setValue", "elementId": id, "name": label(attribute(element, kAXTitleAttribute as CFString))]
    }
    throw NSError(domain: "DesktopControl", code: 9, userInfo: [NSLocalizedDescriptionKey: "不支持的操作"])
}

do {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    let request = try JSONDecoder().decode(Request.self, from: input)
    let result = try run(request)
    let data = try JSONSerialization.data(withJSONObject: ["ok": true, "result": result], options: [.fragmentsAllowed])
    FileHandle.standardOutput.write(data)
} catch {
    let data = try! JSONSerialization.data(withJSONObject: ["ok": false, "error": error.localizedDescription])
    FileHandle.standardOutput.write(data)
    exit(1)
}
