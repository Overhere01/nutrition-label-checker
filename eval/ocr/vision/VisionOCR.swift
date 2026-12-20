// Apple Vision text recognition as a line-oriented helper for Node.
// Reads one base64-encoded image per line on stdin; writes one JSON line per image
// on stdout: {"text": "...", "confidence": 0.93, "lines": [...]} or {"error": "..."}.
// "lines" lists Vision's own text lines, top to bottom, each with its confidence and bounds
// (normalized, origin top-left), for the allergen check.
// Text is rebuilt line by line: boxes whose vertical centres are close are joined
// left to right, so a label stays on the same line as its amount and %DV.
import Foundation
import Vision
import CoreGraphics
import ImageIO

// Options: --no-correction turns off language correction; --words a,b,c adds custom vocabulary.
let args = CommandLine.arguments
let languageCorrection = !args.contains("--no-correction")
let customWords: [String] = {
  guard let i = args.firstIndex(of: "--words"), i + 1 < args.count else { return [] }
  return args[i + 1].split(separator: ",").map(String.init)
}()

func recognize(_ data: Data) throws -> [String: Any] {
  guard let source = CGImageSourceCreateWithData(data as CFData, nil),
        let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
    return ["error": "could not decode image"]
  }
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = languageCorrection
  request.recognitionLanguages = ["en-US"]
  if !customWords.isEmpty { request.customWords = customWords }
  try VNImageRequestHandler(cgImage: image).perform([request])

  let boxes: [(rect: CGRect, text: String, confidence: Float)] = (request.results ?? []).compactMap {
    guard let top = $0.topCandidates(1).first else { return nil }
    return ($0.boundingBox, top.string, top.confidence)
  }
  // Vision's y axis points up, so sort by descending midY for top-to-bottom order.
  var lines: [[(rect: CGRect, text: String, confidence: Float)]] = []
  for box in boxes.sorted(by: { $0.rect.midY > $1.rect.midY }) {
    if let i = lines.firstIndex(where: { abs($0[0].rect.midY - box.rect.midY) < max($0[0].rect.height, box.rect.height) * 0.5 }) {
      lines[i].append(box)
    } else {
      lines.append([box])
    }
  }
  let sortedLines = lines.map { $0.sorted { $0.rect.minX < $1.rect.minX } }
  let text = sortedLines.map { $0.map(\.text).joined(separator: " ") }.joined(separator: "\n")
  // For the allergen check: Vision's own lines, not the rows above. On a tilted photo a row can join two
  // printed lines out of order ("ALMONDS... INGREDIENTS: ..."); Vision's lines keep each printed line whole.
  let lineInfo: [[String: Any]] = boxes.sorted { $0.rect.midY > $1.rect.midY }.map { box in
    [
      "text": box.text,
      "confidence": Double(box.confidence),
      "minX": Double(box.rect.minX), "maxX": Double(box.rect.maxX),
      "minY": Double(1 - box.rect.maxY), "maxY": Double(1 - box.rect.minY),
    ]
  }

  let confidence = boxes.isEmpty ? 0 : boxes.map { Double($0.confidence) }.reduce(0, +) / Double(boxes.count)
  return ["text": text, "confidence": confidence, "lines": lineInfo]
}

setvbuf(stdout, nil, _IOLBF, 0)
while let line = readLine(strippingNewline: true) {
  var reply: [String: Any]
  if let data = Data(base64Encoded: line) {
    do { reply = try recognize(data) } catch { reply = ["error": "\(error)"] }
  } else {
    reply = ["error": "input is not base64"]
  }
  let json = try JSONSerialization.data(withJSONObject: reply)
  print(String(data: json, encoding: .utf8)!)
}
