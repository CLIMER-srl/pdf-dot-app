import SwiftUI
import CoreGraphics

@main
struct RenderProbe: App {
    private let image: CGImage? = {
        var bytes = [UInt8](repeating: 0, count: 320 * 240 * 4)
        let result = bytes.withUnsafeMutableBufferPointer {
            pdf_probe_control_rgba($0.baseAddress, $0.count)
        }
        guard result == 0, let provider = CGDataProvider(data: Data(bytes) as CFData) else { return nil }
        return CGImage(width: 320, height: 240, bitsPerComponent: 8, bitsPerPixel: 32,
            bytesPerRow: 1280, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
            provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }()
    var body: some Scene {
        WindowGroup {
            if let image { Image(decorative: image, scale: 1).resizable().scaledToFit().accessibilityLabel("PDF control page") }
            else { Text("Could not render the control page") }
        }
    }
}
