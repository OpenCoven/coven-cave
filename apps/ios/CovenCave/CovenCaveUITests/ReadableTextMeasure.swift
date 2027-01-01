import XCTest

extension XCTestCase {
    /// Measures the drawn contrast of every label containing `words` that is
    /// wholly inside `area`: its strongest ink against its commonest colour, from
    /// the pixels, so a tinted card or a dimmed row counts as a person sees it
    /// (#7362). Give an area that nothing floats over.
    @MainActor
    func assertReadable(_ words: [String], in app: XCUIApplication, inside area: CGRect? = nil,
                        file: StaticString = #filePath, line: UInt = #line) {
        let visible = area ?? app.windows.firstMatch.frame
        assertReadable(in: app, file: file, line: line) {
            words.map { word in
                (word, app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", word)).allElementsBoundByIndex
                    .map(\.frame).filter { !$0.isEmpty && visible.contains($0) })
            }
        }
    }

    /// The same measure for areas a test works out itself.
    @MainActor
    func assertReadable(in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line,
                        areas: () -> [(name: String, frames: [CGRect])]) {
        let window = app.windows.firstMatch
        var found = areas()
        var image: CGImage?
        // The picture and the frames must show the same moment.
        for _ in 0..<5 {
            image = window.screenshot().image.cgImage
            let after = areas()
            if after.map(\.frames) == found.map(\.frames) { break }
            found = after
            image = nil
        }
        guard let image else { return XCTFail("the screen never held still", file: file, line: line) }
        let bounds = window.frame, width = image.width, height = image.height
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        CGContext(data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)?
            .draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        let scale = CGFloat(width) / bounds.width
        func light(_ color: Int) -> Double {
            func linear(_ byte: Int) -> Double {
                let value = Double(byte) / 255
                return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * linear(color >> 16) + 0.7152 * linear(color >> 8 & 255) + 0.0722 * linear(color & 255)
        }
        for (name, frames) in found {
            XCTAssertFalse(frames.isEmpty, "\(name) is not on screen", file: file, line: line)
            for frame in frames {
                var counts: [Int: Int] = [:]
                let area = frame.offsetBy(dx: -bounds.minX, dy: -bounds.minY)
                for y in max(0, Int(area.minY * scale))..<min(height, Int(area.maxY * scale)) {
                    for x in max(0, Int(area.minX * scale))..<min(width, Int(area.maxX * scale)) {
                        let i = (y * width + x) * 4
                        counts[Int(pixels[i]) << 16 | Int(pixels[i + 1]) << 8 | Int(pixels[i + 2]), default: 0] += 1
                    }
                }
                let ground = light(counts.max { $0.value < $1.value }?.key ?? 0)
                let ratio = counts.keys.map { ink -> Double in
                    let other = light(ink)
                    return (max(ground, other) + 0.05) / (min(ground, other) + 0.05)
                }.max() ?? 1
                if ratio < 1.05 {
                    XCTFail("\(name) is covered or not drawn", file: file, line: line)
                } else {
                    XCTAssertGreaterThanOrEqual(ratio, 4.5, "\(name) is too faint to read", file: file, line: line)
                }
            }
        }
    }
}
