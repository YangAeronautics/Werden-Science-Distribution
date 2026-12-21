"""Crop exact uniform borders of a local RGB PNG into a *new* PNG (original)."""
import argparse
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    try:
        from PIL import Image, ImageChops
    except ImportError:
        parser.error('Local Pillow unavailable; leave source unchanged.')
    if args.output.suffix.lower() != '.png':
        parser.error('output must be a new PNG file')
    with Image.open(args.source, formats=['PNG']) as image:
        if image.mode != 'RGB' or image.width * image.height > 20_000_000:
            parser.error('only RGB images up to 20 megapixels are supported')
        bg = Image.new('RGB', image.size, image.getpixel((0, 0)))
        box = ImageChops.difference(image, bg).getbbox()
        if not box:
            parser.error('uniform image; no content boundary')
        left, top, right, bottom = box
        box = (max(0, left-4), max(0, top-4), min(image.width, right+4), min(image.height, bottom+4))
        with args.output.open('xb') as output:
            image.crop(box).save(output, format='PNG')
        print(f'Crop box: {box}; compare source and output before use.')


if __name__ == '__main__':
    main()
