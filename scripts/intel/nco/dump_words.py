"""
Dump word coordinates from the official NCO 2015 Volume I PDF (DGE, Ministry of
Labour & Employment) for the concordance table, so the TypeScript parser
(lib/intel/providers/nco.ts) can rebuild rows from columns.

Controlled ingestion: the PDF itself stays the source of truth. It is not
committed; its URL and SHA-256 are recorded in data/intel/reference/nco2015/source.json.

    python -I scripts/intel/nco/dump_words.py <nco_vol1.pdf> <out.json> [first_pdf_page] [last_pdf_page]

Requires PyMuPDF (pip install pymupdf). Page numbers are 1-based PDF page indices.
"""
import hashlib
import json
import sys

import pymupdf


def main():
    src, out = sys.argv[1], sys.argv[2]
    first = int(sys.argv[3]) if len(sys.argv) > 3 else 1
    data = open(src, "rb").read()
    doc = pymupdf.open(src)
    last = int(sys.argv[4]) if len(sys.argv) > 4 else doc.page_count
    pages = []
    for i in range(first - 1, last):
        page = doc[i]
        words = [[round(w[0], 1), round(w[1], 1), round(w[2], 1), round(w[3], 1), w[4]] for w in page.get_text("words")]
        pages.append({"pdf_page": i + 1, "width": page.rect.width, "height": page.rect.height, "words": words})
    json.dump({"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "page_count": doc.page_count, "pages": pages}, open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"dumped {len(pages)} pages ({first}-{last}) of {doc.page_count}")


if __name__ == "__main__":
    main()
