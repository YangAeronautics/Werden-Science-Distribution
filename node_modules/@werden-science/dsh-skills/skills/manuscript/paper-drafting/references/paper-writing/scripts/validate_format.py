"""Check a local PDF against a caller-confirmed inclusive total page limit."""
import argparse
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pdf', type=Path)
    parser.add_argument('--max-pages', required=True, type=int)
    args = parser.parse_args()
    if args.max_pages < 1:
        parser.error('max-pages must be positive')
    try:
        from pypdf import PdfReader
    except ImportError:
        parser.exit(2, 'NOT CHECKED: local pypdf unavailable\n')
    if args.pdf.is_symlink() or not args.pdf.is_file() or args.pdf.stat().st_size > 32*1024*1024:
        parser.error('expected a local regular PDF no larger than 32 MiB')
    try:
        with args.pdf.open('rb') as stream:
            doc = PdfReader(stream, strict=True)
            if doc.is_encrypted:
                parser.exit(2, 'NOT CHECKED: encrypted PDF\n')
            pages = len(doc.pages)
    except Exception as error:
        parser.exit(2, f'NOT CHECKED: PDF could not be read: {error}\n')
    if pages < 1:
        parser.exit(2, 'NOT CHECKED: empty document\n')
    print(f'Total pages including references: {pages}; stated limit: {args.max_pages}. Only page count checked.')
    return int(pages > args.max_pages)


if __name__ == '__main__':
    raise SystemExit(main())
