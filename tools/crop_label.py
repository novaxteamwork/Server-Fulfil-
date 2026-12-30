#!/usr/bin/env python3
"""
Cắt từng trang PDF nhãn vận chuyển ôm sát khung chữ nhật ngoài cùng (bỏ lề trắng, chừa biên an toàn).

- Giữ nguyên chất lượng: nội dung gốc (ảnh 300 dpi hoặc vector) được nhúng lại dưới dạng tham chiếu,
  KHÔNG chụp lại / nén lại → barcode giữ nguyên độ sắc nét.
- Mặc định giữ tỉ lệ 1:1 như file gốc. Tuỳ chọn --fit-4x6: đặt vào trang 288×432 pt, căn giữa, không bóp méo.
- Tìm khung theo thứ tự: (1) hình chữ nhật vector  (2) điểm ảnh gốc của ảnh nhúng  (3) chụp trang ở 200 dpi.
- Kiểm tra an toàn: khung bất thường → giữ nguyên trang.
- Tuỳ chọn --barcode <tool>: đọc mã vạch trước/sau khi cắt (Apple Vision); nếu bản cắt mất mã vạch → dùng bản gốc.

Dùng:  python crop_label.py in.pdf out.pdf [--margin 2] [--fit-4x6] [--rotate auto|none] [--barcode tools/bin/barcode] [--json]
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile

import pymupdf

LETTER_TOL = 0.5


def dark_bbox(gray: bytes, w: int, h: int, threshold: int = 160, min_dark: int = 2):
    """Hộp bao các điểm ảnh tối (đơn vị pixel). Dùng thao tác bytes (chạy bằng C) để nhanh."""
    table = bytes((0x31 if v < threshold else 0x30) for v in range(256))
    m = gray.translate(table)
    top = bottom = None
    left, right = w, -1
    for y in range(h):
        row = m[y * w:(y + 1) * w]
        if row.count(0x31) < min_dark:
            continue
        if top is None:
            top = y
        bottom = y
        a, b = row.find(0x31), row.rfind(0x31)
        left, right = min(left, a), max(right, b)
    if top is None:
        return None
    return left, top, right + 1, bottom + 1


def gray_samples(pix: pymupdf.Pixmap):
    if pix.alpha:
        pix = pymupdf.Pixmap(pix, 0)
    if pix.colorspace is None or pix.colorspace.n != 1:
        pix = pymupdf.Pixmap(pymupdf.csGRAY, pix)
    s = pix.samples
    if pix.stride != pix.width:  # bỏ byte đệm cuối dòng nếu có
        s = b"".join(s[y * pix.stride: y * pix.stride + pix.width] for y in range(pix.height))
    return s, pix.width, pix.height


def frame_from_vectors(page: pymupdf.Page):
    """Hình chữ nhật vector lớn nhất (khung nhãn) nếu chiếm phần đáng kể của trang."""
    best = None
    for d in page.get_drawings():
        items = d.get("items", [])
        kinds = {i[0] for i in items}
        # khung = lệnh 're'/'qu', hoặc đường gấp khúc chỉ gồm đoạn thẳng ngang/dọc (≥3 cạnh)
        is_rect = kinds & {"re", "qu"} or (kinds == {"l"} and len(items) >= 3 and all(abs(i[1].x - i[2].x) < 0.5 or abs(i[1].y - i[2].y) < 0.5 for i in items))
        if not is_rect or not d.get("color"):  # chỉ khung có nét viền
            continue
        r = pymupdf.Rect(d["rect"])
        if r.width < 72 or r.height < 72:
            continue
        r = r + (-(d.get("width") or 0) / 2, -(d.get("width") or 0) / 2, (d.get("width") or 0) / 2, (d.get("width") or 0) / 2)  # tính cả độ dày nét
        if best is None or r.get_area() > best.get_area():
            best = r
    if best and best.get_area() > 0.15 * page.rect.get_area():
        return best | best  # copy
    return None


def frame_from_images(page: pymupdf.Page, doc: pymupdf.Document):
    """Dò khung trong điểm ảnh GỐC của ảnh nhúng lớn nhất, đổi sang toạ độ trang."""
    infos = [i for i in page.get_image_info(xrefs=True) if i.get("xref")]
    if not infos:
        return None
    info = max(infos, key=lambda i: pymupdf.Rect(i["bbox"]).get_area())
    if pymupdf.Rect(info["bbox"]).get_area() < 0.10 * page.rect.get_area():
        return None
    pix = pymupdf.Pixmap(doc, info["xref"])
    gray, w, h = gray_samples(pix)
    bb = dark_bbox(gray, w, h)
    if not bb:
        return None
    x0, y0, x1, y1 = bb
    unit = pymupdf.Rect(x0 / w, y0 / h, x1 / w, y1 / h)
    return unit * pymupdf.Matrix(info["transform"])  # đơn vị ảnh → toạ độ trang


def frame_from_render(page: pymupdf.Page, dpi: int = 200):
    pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY, alpha=False)
    gray, w, h = gray_samples(pix)
    bb = dark_bbox(gray, w, h)
    if not bb:
        return None
    sx, sy = page.rect.width / w, page.rect.height / h
    return pymupdf.Rect(bb[0] * sx, bb[1] * sy, bb[2] * sx, bb[3] * sy)


def detect_frame(page, doc):
    for method, fn in (("vector", lambda: frame_from_vectors(page)), ("image", lambda: frame_from_images(page, doc)), ("render", lambda: frame_from_render(page))):
        try:
            r = fn()
        except Exception as e:  # thử cách tiếp theo
            r = None
        if r is not None and not r.is_empty:
            return method, r
    return None, None


def sane(rect: pymupdf.Rect, page_rect: pymupdf.Rect):
    if rect.width < 100 or rect.height < 100:  # nhỏ hơn ~1.4 inch → nghi ngờ
        return False
    if rect.get_area() < 0.04 * page_rect.get_area():
        return False
    ratio = max(rect.width, rect.height) / min(rect.width, rect.height)
    return ratio < 4


def render_png(doc, pno, path, dpi=300):
    doc[pno].get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY, alpha=False).save(path)


def read_barcodes(tool, pdf_doc, tmpdir, tag):
    """Đọc mã vạch TỪNG TRANG. Trả về list (mỗi trang một list payload) hoặc None nếu không có công cụ."""
    if not tool or not os.path.exists(tool):
        return None
    files = []
    for pno in range(pdf_doc.page_count):
        p = os.path.join(tmpdir, f"{tag}_{pno}.png")
        render_png(pdf_doc, pno, p)
        files.append(p)
    try:
        r = subprocess.run([tool, *files], capture_output=True, timeout=120, text=True)
        data = {d["file"]: d["codes"] for d in json.loads(r.stdout or "[]")}
    except Exception:
        return None
    return [[{"type": c["type"], "payload": c["payload"]} for c in data.get(f, [])] for f in files]


def tracking_from_payloads(codes):
    """USPS IMpb (GS1-128): '420'+ZIP(5/9)+[FNC1]+tracking(20–22 số, bắt đầu 92–95). UPS: 1Z…"""
    for c in codes or []:
        raw = c["payload"] or ""
        p = re.sub(r"[\x1d\s]", "", raw)
        m = re.search(r"1Z[0-9A-Z]{16}", p)
        if m:
            return m.group(0)
        # GS1: '420'+ZIP ␝ tracking — ký tự phân cách (FNC1/GS) cho biết CHÍNH XÁC chỗ tracking bắt đầu
        if "\x1d" in raw:
            head, _, tail = raw.partition("\x1d")
            t = re.sub(r"\D", "", tail)
            if re.sub(r"\D", "", head).startswith("420") and re.fullmatch(r"9[2-5]\d{18,24}", t):
                return t
        digits = re.sub(r"\D", "", p)
        if digits.startswith("420"):
            # Không có ký tự phân cách: ZIP 5 hoặc 9 số. ZIP+4 có 4 số cuối bắt đầu 92–95 (vd. 80117-9351) dễ bị
            # nhận nhầm khi thử ZIP 5 trước → ưu tiên tracking đúng chuẩn 22 số, rồi 20 số
            cands = [digits[3 + z:] for z in (5, 9)]
            cands = [x for x in cands if re.fullmatch(r"9[2-5]\d{18,24}", x)]
            for n in (22, 20):
                for x in cands:
                    if len(x) == n:
                        return x
            if cands:
                return min(cands, key=len)
        if re.fullmatch(r"9[2-5]\d{18,24}", digits):
            return digits
    return ""


def content_hash(doc, pno):
    """Mã nhận dạng nội dung của MỘT nhãn: hash dữ liệu ảnh gốc + nội dung trang (không phụ thuộc file chứa)."""
    h = hashlib.sha256()
    page = doc[pno]
    try:
        h.update(page.read_contents())
    except Exception:
        pass
    for img in page.get_images(full=True):
        try:
            h.update(doc.xref_stream_raw(img[0]) or b"")
        except Exception:
            pass
    return h.hexdigest()


def place(out, src, pno, clip, fit_4x6, rotate):
    w, h = clip.width, clip.height
    if fit_4x6:
        rot = 90 if (rotate == "auto" and w > h) else 0
        np_ = out.new_page(width=288, height=432)
        np_.show_pdf_page(np_.rect, src, pno, clip=clip, keep_proportion=True, rotate=rot)
    else:
        np_ = out.new_page(width=w, height=h)
        np_.show_pdf_page(np_.rect, src, pno, clip=clip)  # 1:1, nội dung gốc nhúng dạng Form XObject
    return np_


def crop(src_path, out_path, margin=2.0, fit_4x6=False, rotate="auto", barcode_tool=None, split_dir=None, no_crop=False):
    src = pymupdf.open(src_path)
    out = pymupdf.open()
    pages, clips = [], []
    for pno, page in enumerate(src):
        info = {"page": pno + 1, "orig_size": [round(page.rect.width, 2), round(page.rect.height, 2)], "content_hash": content_hash(src, pno)}
        method, frame = (None, None) if no_crop else detect_frame(page, src)
        if no_crop:
            clip = page.rect
            info.update(method="none", cropped=False)
        elif frame is None or not sane(frame, page.rect):
            clip = page.rect
            info.update(method=method or "none", cropped=False, warning="Không xác định được khung — giữ nguyên trang")
        else:
            clip = (frame + (-margin, -margin, margin, margin)) & page.rect
            info.update(method=method, cropped=True, frame=[round(v, 2) for v in frame])
        clips.append(clip)
        np_ = place(out, src, pno, clip, fit_4x6 and not no_crop, rotate)
        info["out_size"] = [round(np_.rect.width, 2), round(np_.rect.height, 2)]
        pages.append(info)

    result = {"pages": pages, "fallback_to_original": False}
    with tempfile.TemporaryDirectory() as td:
        before = read_barcodes(barcode_tool, src, td, "before")
        after = read_barcodes(barcode_tool, out, td, "after")
    if before is not None:
        lost_any = False
        for i, info in enumerate(pages):
            b, a = before[i], (after[i] if after else [])
            info["tracking"] = tracking_from_payloads(a) or tracking_from_payloads(b)
            info["barcodes"] = len(a)
            lost = {c["payload"] for c in b} - {c["payload"] for c in a}
            if lost:  # bản cắt trang này mất mã vạch → dùng trang gốc
                lost_any = True
                info.update(fallback_to_original=True, warning=f"Trang {i + 1}: bản cắt mất {len(lost)} mã vạch — dùng trang gốc")
        if lost_any:  # dựng lại file ra: trang lỗi dùng nguyên trang gốc
            out = pymupdf.open()
            for i, info in enumerate(pages):
                place(out, src, i, src[i].rect if info.get("fallback_to_original") else clips[i], fit_4x6 and not info.get("fallback_to_original") and not no_crop, rotate)
                info["out_size"] = [round(out[-1].rect.width, 2), round(out[-1].rect.height, 2)]
            result["fallback_to_original"] = all(p.get("fallback_to_original") for p in pages)
        result["tracking"] = pages[0].get("tracking", "")
    else:
        result["barcode_reader"] = "không khả dụng"

    out.save(out_path, garbage=3, deflate=True)
    if split_dir:  # mỗi nhãn một file PDF riêng
        os.makedirs(split_dir, exist_ok=True)
        for i, info in enumerate(pages):
            one = pymupdf.open()
            one.insert_pdf(out, from_page=i, to_page=i)
            f = os.path.join(split_dir, f"label_{i + 1}.pdf")
            one.save(f, garbage=3, deflate=True)
            info["file"] = f
    return result


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("input"); ap.add_argument("output")
    ap.add_argument("--margin", type=float, default=2.0, help="biên an toàn quanh khung, đơn vị pt (mặc định 2)")
    ap.add_argument("--fit-4x6", action="store_true", help="chuẩn hoá mỗi trang về 288×432 pt, căn giữa, không bóp méo")
    ap.add_argument("--rotate", choices=["auto", "none"], default="auto", help="tự xoay nhãn nằm ngang khi --fit-4x6")
    ap.add_argument("--barcode", default=None, help="đường dẫn công cụ đọc mã vạch (tools/bin/barcode)")
    ap.add_argument("--split-dir", default=None, help="tách mỗi nhãn (mỗi trang) ra một file PDF riêng trong thư mục này")
    ap.add_argument("--no-crop", action="store_true", help="không cắt, chỉ tách trang + đọc mã vạch")
    ap.add_argument("--json", action="store_true", help="in kết quả dạng JSON")
    a = ap.parse_args()
    try:
        r = crop(a.input, a.output, a.margin, a.fit_4x6, a.rotate, a.barcode, a.split_dir, a.no_crop)
    except Exception as e:
        print(json.dumps({"error": str(e)}) if a.json else f"Lỗi: {e}", file=sys.stdout)
        sys.exit(2)
    if a.json:
        print(json.dumps(r, ensure_ascii=False))
    else:
        for p in r["pages"]:
            print(f"Trang {p['page']}: {p['method']} {p['orig_size']} → {p['out_size']}{'' if p['cropped'] else ' (giữ nguyên)'}"
                  + (f" | tracking {p.get('tracking') or '(không đọc được)'}" if 'tracking' in p else ''))
        if r.get("warning"):
            print("Cảnh báo:", r["warning"])


if __name__ == "__main__":
    main()
