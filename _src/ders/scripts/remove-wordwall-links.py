"""Remove the Wordwall activities of the listed topics, in the curriculum data and the published PDFs.

Requires PyMuPDF. Run from any folder: python3 scripts/remove-wordwall-links.py
For each topic, the Wordwall links in the "Süreçte kullanılabilecek oyunlar/materyaller" cell are
removed: in the PDF their text, underline and link area; in the data the materials text and the
topic's link list. The cell is left empty and the book shows no activity buttons for the topic.
Running it again changes nothing.
"""
import hashlib
import json
from collections import Counter
from pathlib import Path
import re

import pymupdf as fitz

PUBLIC = Path(__file__).resolve().parents[1] / 'public'

REMOVED = {
    # Kanaatkârlık, Emanete Riayet Etmek, Konuşma Adabı, Mesuliyet, Sevgi, Arkadaşlık ve Dostluk,
    # Millî / Dinî Değerler, Sıla-i Rahim, Kardeşlik
    '7-10': [9, 10, 25, 27, 34, 35, 39, 42, 55],
    # Kardeşlik, Millî / Dinî Değerler, Sevgi, Arkadaşlık ve Dostluk, Terbiye, İş Ahlakı, Mesûliyet
    '11-14': [16, 18, 20, 22, 25, 28, 59],
}


def is_wordwall(href):
    return re.match(r'^https?://(www\.)?wordwall\.net/', href) is not None


def tokens(text):
    return Counter(re.findall(r'\S+', text))


def remove_from_page(page, hrefs):
    """Clears each printed link line (text and underline); the redaction also drops its link area."""
    lines = [line for block in page.get_text('dict')['blocks'] for line in block.get('lines', [])
             if ''.join(span['text'] for span in line['spans']).strip() in hrefs]
    assert sorted(''.join(span['text'] for span in line['spans']).strip() for line in lines) == sorted(hrefs), \
        f'page {page.number + 1}: printed links differ from {hrefs}'
    for line in lines:
        span = line['spans'][0]
        baseline, size = span['origin'][1], span['size']
        page.add_redact_annot(fitz.Rect(line['bbox'][0] - 1, baseline - .8 * size, line['bbox'][2] + 1, baseline + .25 * size), fill=False)
    page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE, graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED)
    page = page.parent.reload_page(page)
    assert not any(link.get('uri') in hrefs for link in page.get_links()), f'page {page.number + 1}: link area left'
    return page


def run(age, numbers):
    data_file = PUBLIC / 'data' / f'ahlak-mufredati-{age}.json'
    data = json.loads(data_file.read_text())
    pdf_file = PUBLIC / 'assets' / 'ahlak-mufredati' / age / data['pdfFile']
    document = fitz.open(pdf_file)
    changed = False
    for number in numbers:
        topic = data['topics'][number - 1]
        assert topic['number'] == number
        materials = next(section for section in topic['sections'] if section['key'] == 'materials')
        printed = [href for href in materials['text'].split() if is_wordwall(href)]
        if not printed:
            assert not any(is_wordwall(href) for href in topic['links']), f'{age} {number}'
            continue
        for index in materials['pages']:
            page = document[index - 1]
            on_page = [href for href in printed if href in page.get_text()]
            if not on_page:
                continue
            before = page.get_text()
            page = remove_from_page(page, on_page)
            assert tokens(page.get_text()) == tokens(before) - Counter(on_page), f'{age} {number}: unexpected text change'
            print(f'{age} konu {number} ({topic["title"]}), sayfa {index}: {len(on_page)} etkinlik kaldırıldı')
        materials['text'] = '\n'.join(word for word in materials['text'].split('\n') if word.strip() not in printed).strip()
        topic['links'] = [href for href in topic['links'] if not is_wordwall(href)]
        assert not materials['text'], f'{age} {number}: {materials["text"]!r}'
        changed = True
    if not changed:
        return
    temporary = pdf_file.with_suffix('.tmp.pdf')
    document.save(temporary, garbage=4, deflate=True)
    document.close()
    temporary.replace(pdf_file)
    data['pdfSha256'] = hashlib.sha256(pdf_file.read_bytes()).hexdigest()
    data_file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    for age, numbers in REMOVED.items():
        run(age, numbers)
