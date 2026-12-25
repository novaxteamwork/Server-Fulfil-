// Đọc mã vạch / QR trên ảnh bằng Apple Vision (có sẵn trong macOS, không cần cài thêm).
// Dùng: barcode <ảnh.png> [ảnh2.png …]  → in JSON: [{"file":…, "codes":[{"type":…, "payload":…}]}]
import Foundation
import Vision
import AppKit

var out: [[String: Any]] = []
for path in CommandLine.arguments.dropFirst() {
    var codes: [[String: String]] = []
    if let img = NSImage(contentsOfFile: path), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) {
        let req = VNDetectBarcodesRequest()
        let handler = VNImageRequestHandler(cgImage: cg, options: [:])
        try? handler.perform([req])
        for r in req.results ?? [] {
            if let p = r.payloadStringValue { codes.append(["type": r.symbology.rawValue, "payload": p]) }
        }
    }
    out.append(["file": path, "codes": codes])
}
let data = try! JSONSerialization.data(withJSONObject: out, options: [])
print(String(data: data, encoding: .utf8)!)
