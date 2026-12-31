import AVFoundation
import SwiftUI
import VisionKit

/// Live-camera QR scanner for the desktop's pairing invite. Availability-gated:
/// hidden on hardware without a camera / without Data Scanner support (older
/// devices, the simulator, Designed-for-iPad on Mac) — those paths pair via
/// paste or the covencave:// link instead.
struct QRScannerSheet: UIViewControllerRepresentable {
    /// Why scanning is or isn't offered. A camera the person turned off is not
    /// the same as a device that has none: only the first can be put right.
    enum Access: Equatable {
        case ready, cameraOff, cameraRestricted, unsupported

        /// Nothing here can turn scanning on, so the link is the way in.
        var needsLink: Bool { self == .unsupported || self == .cameraRestricted }

        static func resolve(supported: Bool, camera: AVAuthorizationStatus) -> Access {
            guard supported else { return .unsupported }
            switch camera {
            case .denied: return .cameraOff
            // Screen Time or a managed device: Cave's Settings page can't lift it.
            case .restricted: return .cameraRestricted
            default: return .ready
            }
        }

        @MainActor static var current: Access {
            #if DEBUG
            // Simulators have no scanner, so its states need a preview.
            let arguments = ProcessInfo.processInfo.arguments
            if arguments.contains("--ui-preview-scanner-ready") { return .ready }
            if arguments.contains("--ui-preview-scanner-camera-off") { return .cameraOff }
            #endif
            return resolve(supported: DataScannerViewController.isSupported,
                           camera: AVCaptureDevice.authorizationStatus(for: .video))
        }
    }

    let onScan: (String) -> Void
    /// The camera would not start, so the sheet would stay black.
    var onUnavailable: () -> Void = {}

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr])],
            qualityLevel: .balanced,
            isHighlightingEnabled: true
        )
        scanner.delegate = context.coordinator
        do { try scanner.startScanning() } catch { Task { @MainActor in onUnavailable() } }
        return scanner
    }

    static func dismantleUIViewController(_ controller: DataScannerViewController, coordinator: Coordinator) {
        controller.stopScanning()
        controller.delegate = nil
    }

    func updateUIViewController(_ controller: DataScannerViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(onScan: onScan) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        private let onScan: (String) -> Void
        private var delivered = false

        init(onScan: @escaping (String) -> Void) { self.onScan = onScan }

        func dataScanner(
            _ dataScanner: DataScannerViewController,
            didAdd addedItems: [RecognizedItem],
            allItems: [RecognizedItem]
        ) {
            guard !delivered else { return }
            for item in addedItems {
                if case .barcode(let barcode) = item, let payload = barcode.payloadStringValue {
                    delivered = true
                    dataScanner.stopScanning()
                    onScan(payload)
                    return
                }
            }
        }
    }
}
