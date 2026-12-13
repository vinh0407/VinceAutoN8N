"""
MoviePy 2.x Stylized Video Editor Helper (https://github.com/Zulko/moviepy)
Renders vertical (9:16) or horizontal (16:9) videos with optional new Vietnamese voiceover.
Usage:
  python scripts/moviepy_editor.py --input in.mp4 --output out.mp4 [--audio voice.mp3] [--orientation vertical|horizontal]
"""
import argparse
from moviepy import AudioFileClip, VideoFileClip


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--audio", default="")
    parser.add_argument("--orientation", choices=["vertical", "horizontal"], default="vertical")
    args = parser.parse_args()

    clip = VideoFileClip(args.input)
    target_w, target_h = (1080, 1920) if args.orientation == "vertical" else (1920, 1080)
    target_ratio = target_w / target_h
    src_ratio = clip.w / clip.h

    if src_ratio > target_ratio:
        new_w = int(clip.h * target_ratio)
        x1 = (clip.w - new_w) // 2
        clip = clip.cropped(x1=x1, x2=x1 + new_w)
    else:
        new_h = int(clip.w / target_ratio)
        y1 = (clip.h - new_h) // 2
        clip = clip.cropped(y1=y1, y2=y1 + new_h)

    clip = clip.resized((target_w, target_h))

    audio_clip = None
    if args.audio:
        audio_clip = AudioFileClip(args.audio)
        final_dur = min(clip.duration, audio_clip.duration)
        clip = clip.subclipped(0, final_dur).with_audio(audio_clip.subclipped(0, final_dur))

    clip.write_videofile(args.output, codec="libx264", audio_codec="aac", preset="veryfast", logger=None)
    if audio_clip:
        audio_clip.close()
    clip.close()
    print(f"OK: {args.output}")


if __name__ == "__main__":
    main()
