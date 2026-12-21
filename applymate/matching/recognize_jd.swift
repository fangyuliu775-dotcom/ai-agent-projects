import Foundation
import ImageIO
import Vision

let data = FileHandle.standardInput.readDataToEndOfFile()
guard let source = CGImageSourceCreateWithData(data as CFData, nil),
      let metadata = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = metadata[kCGImagePropertyPixelWidth] as? Int,
      let height = metadata[kCGImagePropertyPixelHeight] as? Int,
      (1...16000).contains(width), (1...16000).contains(height), width * height <= 32000000,
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { exit(2) }

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["zh-Hans", "en-US"]
let orientation = CGImagePropertyOrientation(rawValue: metadata[kCGImagePropertyOrientation] as? UInt32 ?? 1) ?? .up
do {
    try VNImageRequestHandler(cgImage: image, orientation: orientation).perform([request])
    for observation in request.results ?? [] {
        if let candidate = observation.topCandidates(1).first { print(candidate.string) }
    }
} catch {
    exit(3)
}
