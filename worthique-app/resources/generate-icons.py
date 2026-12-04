#!/usr/bin/env python3
"""
Worthique 앱 아이콘·스플래시 생성기.

입력
  ../worthique-store-docs/assets/app-icon-512.png  (512x512, W 모노그램 + 프레임)
  ../worthique-app/www/logo.png                    (1024x1024, 같은 로고)

출력
  ../worthique-app/resources/icon.png              (1024, 스토어/리소스 원본)
  ../worthique-app/resources/icon-foreground.png   (적응형 아이콘 전경, 투명 배경)
  ../worthique-app/resources/icon-background.png   (적응형 아이콘 배경 #11100F)
  ../worthique-app/resources/splash.png            (2732x2732, @capacitor/assets 규격)
  ../worthique-app/android/app/src/main/res/mipmap-*/ic_launcher.png
  ../worthique-app/android/app/src/main/res/mipmap-*/ic_launcher_round.png
  ../worthique-app/android/app/src/main/res/mipmap-*/ic_launcher_foreground.png
  ../worthique-app/android/app/src/main/res/drawable*/splash.png

실행:  python3 resources/generate-icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent          # worthique-app/
WORKSPACE = ROOT.parent                               # /workspace
SRC_ICON = WORKSPACE / "worthique-store-docs" / "assets" / "app-icon-512.png"
SRC_LOGO = ROOT / "www" / "logo.png"
RES = ROOT / "resources"
ANDROID = ROOT / "android" / "app" / "src" / "main" / "res"

DARK = (17, 16, 15, 255)          # #11100F
IVORY = (250, 247, 242, 255)      # #FAF7F2

MIPMAPS = {
    "mdpi": 1.0, "hdpi": 1.5, "xhdpi": 2.0, "xxhdpi": 3.0, "xxxhdpi": 4.0,
}
SPLASHES = {
    "drawable": (480, 320),
    "drawable-land-mdpi": (480, 320),
    "drawable-land-hdpi": (800, 480),
    "drawable-land-xhdpi": (1280, 720),
    "drawable-land-xxhdpi": (1600, 960),
    "drawable-land-xxxhdpi": (1920, 1280),
    "drawable-port-mdpi": (320, 480),
    "drawable-port-hdpi": (480, 800),
    "drawable-port-xhdpi": (720, 1280),
    "drawable-port-xxhdpi": (960, 1600),
    "drawable-port-xxxhdpi": (1280, 1920),
}


def circle_mask(size, ss=4):
    big = Image.new("L", (size * ss, size * ss), 0)
    d = ImageDraw.Draw(big)
    d.ellipse((0, 0, size * ss - 1, size * ss - 1), fill=255)
    return big.resize((size, size), Image.LANCZOS)


def rounded_mask(size, radius_ratio=0.22, ss=4):
    big = Image.new("L", (size * ss, size * ss), 0)
    d = ImageDraw.Draw(big)
    r = int(size * ss * radius_ratio)
    d.rounded_rectangle((0, 0, size * ss - 1, size * ss - 1), radius=r, fill=255)
    return big.resize((size, size), Image.LANCZOS)


def extract_monogram(logo: Image.Image) -> Image.Image:
    """검은 배경 + 골드 W 로고에서 W 획만 투명 배경으로 분리."""
    img = logo.convert("RGBA")
    w, h = img.size
    # 프레임(테두리) 안쪽만 사용
    inset = int(w * 0.14)   # 로고의 둥근 금색 프레임을 잘라내고 W 획만 남깁니다
    img = img.crop((inset, inset, w - inset, h - inset))
    px = img.load()
    w, h = img.size
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    op = out.load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            if lum > 105:
                # 골드 획: 밝을수록 진하게 (가장자리 부드럽게)
                alpha = int(min(255, max(0, (lum - 105) * 3.4)))
                op[x, y] = (r, g, b, alpha)
    bbox = out.getbbox()
    return out.crop(bbox) if bbox else out


def fit_square(img: Image.Image, canvas: int, scale: float) -> Image.Image:
    """img 를 canvas 크기 정사각형의 scale 비율로 중앙 배치."""
    target = max(1, int(canvas * scale))
    ratio = min(target / img.width, target / img.height)
    nw, nh = max(1, int(img.width * ratio)), max(1, int(img.height * ratio))
    resized = img.resize((nw, nh), Image.LANCZOS)
    out = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    out.paste(resized, ((canvas - nw) // 2, (canvas - nh) // 2), resized)
    return out


def build_legacy(icon: Image.Image, size: int, round_icon=False) -> Image.Image:
    base = icon.convert("RGBA").resize((size, size), Image.LANCZOS)
    if round_icon:
        base.putalpha(circle_mask(size))
    return base


def build_splash(width: int, height: int, logo: Image.Image) -> Image.Image:
    canvas = Image.new("RGB", (width, height), IVORY)
    # 중앙에 로고 (짧은 변의 26%)
    target = int(min(width, height) * 0.26)
    mark = fit_square(logo.convert("RGBA"), target, 1.0)
    # 부드러운 그림자
    shadow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    sh = Image.new("RGBA", mark.size, (0, 0, 0, 0))
    sh.paste((20, 20, 20, 40), (0, 0), mark.split()[3].filter(ImageFilter.GaussianBlur(6)))
    shadow.paste(sh, ((width - target) // 2, (height - target) // 2 + 8), sh)
    canvas = Image.alpha_composite(canvas.convert("RGBA"), shadow.filter(ImageFilter.GaussianBlur(4)))
    canvas.paste(mark, ((width - target) // 2, (height - target) // 2), mark)
    return canvas.convert("RGB")


def main():
    RES.mkdir(parents=True, exist_ok=True)
    icon = Image.open(SRC_ICON).convert("RGBA")
    logo = Image.open(SRC_LOGO).convert("RGBA")
    monogram = extract_monogram(logo)

    # 1) 원본/스토어용
    icon.resize((1024, 1024), Image.LANCZOS).save(RES / "icon.png")

    # 2) @capacitor/assets 규격 (1024 아이콘, 2732 스플래시)
    splash_big = build_splash(2732, 2732, icon)
    splash_big.save(RES / "splash.png")
    Image.new("RGB", (2732, 2732), (17, 16, 15)).save(RES / "splash-dark.png")

    # 3) 적응형 아이콘 전경/배경 (@capacitor/assets 규격: 1024)
    fit_square(monogram, 1024, 0.62).save(RES / "icon-foreground.png")
    Image.new("RGBA", (1024, 1024), DARK).save(RES / "icon-background.png")

    # 4) 안드로이드 mipmap
    for name, scale in MIPMAPS.items():
        d = ANDROID / f"mipmap-{name}"
        d.mkdir(parents=True, exist_ok=True)
        legacy_px = int(48 * scale)
        build_legacy(icon, legacy_px).save(d / "ic_launcher.png")
        build_legacy(icon, legacy_px, round_icon=True).save(d / "ic_launcher_round.png")
        fg_px = int(108 * scale)
        fit_square(monogram, fg_px, 0.62).save(d / "ic_launcher_foreground.png")

    # 5) 스플래시
    for name, (w, h) in SPLASHES.items():
        d = ANDROID / name
        d.mkdir(parents=True, exist_ok=True)
        build_splash(w, h, icon).save(d / "splash.png")

    # 6) 적응형 배경색
    (ANDROID / "values" / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<resources>\n'
        '    <color name="ic_launcher_background">#11100F</color>\n'
        '</resources>\n',
        encoding="utf-8",
    )

    print("아이콘·스플래시를 만들었습니다.")


if __name__ == "__main__":
    main()
