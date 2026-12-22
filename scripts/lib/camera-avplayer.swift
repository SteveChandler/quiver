// Optional macOS decoder check for the local relay fixture.
import AVFoundation
import Foundation

guard CommandLine.arguments.count == 2,
      let url = URL(string: CommandLine.arguments[1]),
      url.host == "127.0.0.1", url.scheme == "http" else { exit(2) }

let item = AVPlayerItem(url: url)
let output = AVPlayerItemVideoOutput(pixelBufferAttributes: nil)
item.add(output)
let player = AVPlayer(playerItem: item)
player.isMuted = true
player.play()
let deadline = Date().addingTimeInterval(20)
while Date() < deadline && item.status != .failed {
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    let time = player.currentTime()
    if time.seconds >= 1, output.hasNewPixelBuffer(forItemTime: time),
       let frame = output.copyPixelBuffer(forItemTime: time, itemTimeForDisplay: nil),
       CVPixelBufferGetWidth(frame) == 320, CVPixelBufferGetHeight(frame) == 180 {
        player.pause()
        exit(0)
    }
}
fputs("AVPlayer did not decode the expected 320x180 frame.\n", stderr)
exit(1)
