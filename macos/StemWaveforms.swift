import Accelerate
import AVFoundation

struct StemWaveform: Sendable {
    let duration: Double
    let lows: [Float]
    let highs: [Float]
}

actor StemWaveformReader {
    func read(_ url: URL) -> StemWaveform? {
        guard !Task.isCancelled,
              let file = try? AVAudioFile(forReading: url, commonFormat: .pcmFormatFloat32, interleaved: false),
              let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 16_384),
              let samples = buffer.floatChannelData
        else { return nil }

        let length = file.length
        guard length > 0 else { return nil }
        let bins = min(length, 1024)
        let channelCount = Int(file.processingFormat.channelCount)
        let duration = Double(length) / file.processingFormat.sampleRate
        var lows: [Float] = []
        var highs: [Float] = []
        lows.reserveCapacity(Int(bins))
        highs.reserveCapacity(Int(bins))
        for index in 0..<bins {
            if Task.isCancelled { return nil }
            var remaining = (index + 1) * length / bins - index * length / bins
            var low: Float = .infinity
            var high: Float = -.infinity
            while remaining > 0 {
                let frames = AVAudioFrameCount(min(remaining, AVAudioFramePosition(buffer.frameCapacity)))
                do { try file.read(into: buffer, frameCount: frames) } catch { return nil }
                guard buffer.frameLength > 0 else { return nil }
                let count = vDSP_Length(buffer.frameLength)
                for channel in 0..<channelCount {
                    var channelLow: Float = 0
                    var channelHigh: Float = 0
                    vDSP_minv(samples[channel], 1, &channelLow, count)
                    vDSP_maxv(samples[channel], 1, &channelHigh, count)
                    low = min(low, channelLow)
                    high = max(high, channelHigh)
                }
                remaining -= AVAudioFramePosition(buffer.frameLength)
            }
            guard low.isFinite, high.isFinite else { return nil }
            lows.append(low)
            highs.append(high)
        }
        return StemWaveform(duration: duration, lows: lows, highs: highs)
    }
}
