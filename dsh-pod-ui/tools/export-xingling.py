"""Export the static Xingling character pack from the checked-in source art."""

import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "dsh-pod-ui" / "assets-src"
PACK = ROOT / "xingling"
TITLE = "星玲"

SPRITES = {
    "idle": ("待命", "没有进行中的任务时使用；默认形象。", 0),
    "running-right": ("向右跑", "在界面中向右移动。", 0),
    "running-left": ("向左跑", "在界面中向左移动。", 0),
    "waving": ("挥手", "打招呼、吸引注意，或刚被唤醒。", 2),
    "jumping": ("跳跃", "被点击或悬停时的俏皮反应。", 2),
    "failed": ("遇到问题", "任务失败、受阻或取消；不要用作普通待命。", 3),
    "waiting": ("等待", "等待确认、帮手或用户输入；也可作思考中的表情。", 2),
    "running": ("处理中", "正在执行、分派或处理任务。", 2),
    "review": ("完成待验收", "结果已就绪，可以查看或验收。", 4),
}

ACTIVITIES = {
    "work": ("工作", "用笔记本工作；聊天界面中也用于处理中或分工中。"),
    "refine": ("完善", "拿着清单核对、润色；聊天界面中也用于完成提示。"),
    "learn": ("学习", "读书、学习或查阅资料。"),
    "eat": ("干饭", "拿碗吃饭；适合作为闲时装扮，不表示任务处理中。"),
    "music": ("听音乐", "戴着耳机听歌；适合作为闲时装扮。"),
    "sleep": ("睡觉", "抱枕小憩；只在空闲或休息时使用。"),
}

PORTRAITS = {
    "wave": ("招呼", "新用户欢迎或模块引导开场。"),
    "thumbs-up": ("点赞", "鼓励、确认成功或肯定用户的操作。"),
    "ponder": ("思考", "提示先检查或分析，再给出下一步。"),
    "laptop": ("电脑操作", "引导用户执行与电脑或浏览器有关的操作。"),
    "cheer": ("庆祝", "庆祝进展、欢迎加入或为下一步加油。"),
}


def export_images():
    spec = json.loads((SOURCE / "xingling" / "pet_request.json").read_text(encoding="utf-8"))
    tile_width = spec["atlas"]["cell_width"]
    tile_height = spec["atlas"]["cell_height"]
    atlas = Image.open(SOURCE / "xingling" / "spritesheet-extended.png").convert("RGBA")
    states = []

    def add(group, key, label, usage, image, **details):
        relative = f"states/{key}.png"
        alpha = image.getchannel("A")
        if not alpha.getbbox() or alpha.getextrema()[0] != 0:
            raise ValueError(f"{key} must contain both artwork and transparent pixels")
        image.info.clear()
        image.save(PACK / relative, optimize=True)
        states.append(({
            "id": key,
            "group": group,
            "label": label,
            "file": relative,
            "width": image.width,
            "height": image.height,
            "usage": usage,
            **details,
        }, image))

    def tile(row, column):
        x, y = column * tile_width, row["row"] * tile_height
        return atlas.crop((x, y, x + tile_width, y + tile_height))

    directions = []
    for row in spec["rows"]:
        key = row["state"]
        if "directions" in row:
            if len(row["directions"]) != row["frames"]:
                raise ValueError(f"look directions do not match the source frame count: {key}")
            directions.extend((angle, tile(row, column)) for column, angle in enumerate(row["directions"]))
            continue
        label, usage, frame = SPRITES[key]
        if frame >= row["frames"]:
            raise ValueError(f"still frame outside the source row: {key}")
        add("state", key, label, usage, tile(row, frame))

    for key, (label, usage) in ACTIVITIES.items():
        image = Image.open(SOURCE / f"xingling-activity-{key}.png").convert("RGBA")
        add("activity", f"activity-{key}", label, usage, image)

    for key, (label, usage) in PORTRAITS.items():
        image = Image.open(SOURCE / f"xingling-{key}.png").convert("RGBA")
        add("portrait", f"portrait-{key}", label, usage, image)

    cardinals = {0: "向上看", 45: "向右上看", 90: "向右看", 135: "向右下看",
                 180: "向下看", 225: "向左下看", 270: "向左看", 315: "向左上看"}
    for angle, image in directions:
        degrees = float(angle)
        label = cardinals.get(degrees, f"视线 {degrees:g}°")
        add("look", f"look-{angle.replace('.', '-')}", label,
            "用于视线跟随或方向参考；0° 为上方，顺时针计角。", image,
            directionDegrees=degrees)
    return states


def contact_sheet(states, font_path):
    groups = [
        ("state", "状态与动作", 9),
        ("activity", "日常形态", 6),
        ("portrait", "引导表情", 5),
        ("look", "视线方向", 8),
    ]
    width, margin, gap, card_height = 1560, 54, 12, 224
    sections = [
        (group, label, columns, [(state, image) for state, image in states if state["group"] == group])
        for group, label, columns in groups
    ]
    height = 179 + sum(
        56 + (len(entries) + columns - 1) // columns * (card_height + gap)
        for _, _, columns, entries in sections
    ) + 16
    sheet = Image.new("RGB", (width, height), "#f3effd")
    draw = ImageDraw.Draw(sheet)
    title = ImageFont.truetype(font_path, 68)
    heading = ImageFont.truetype(font_path, 29)
    caption = ImageFont.truetype(font_path, 23)
    detail = ImageFont.truetype(font_path, 18)
    ink, muted = "#25204b", "#554c79"

    draw.rectangle((0, 0, width, 154), fill="#272047")
    draw.text((margin, 23), f"{TITLE} · 形象设定图集", font=title, fill="#fffaff")
    draw.text((margin + 4, 105), "XINGLING  /  CHARACTER REFERENCE", font=caption, fill="#dbd0ff")
    draw.text((width - margin, 105), f"{len(states)} 张透明原画切图", font=caption,
              fill="#dbd0ff", anchor="ra")

    y = 179
    for number, (group, label, columns, entries) in enumerate(sections, 1):
        draw.text((margin, y), f"{number:02d}  {label}", font=heading, fill=ink)
        if group == "look":
            draw.text((width - margin, y + 5), "0° 朝上 · 顺时针", font=caption, fill=muted, anchor="ra")
        y += 44
        card_width = (width - 2 * margin - (columns - 1) * gap) // columns
        for index, (state, image) in enumerate(entries):
            col, row = index % columns, index // columns
            left, top = margin + col * (card_width + gap), y + row * (card_height + gap)
            draw.rounded_rectangle((left, top, left + card_width, top + card_height),
                                   radius=14, fill="#fffafe", outline="#ded4f5", width=2)
            artwork = image.crop(image.getchannel("A").getbbox())
            artwork.thumbnail((card_width - 18, 143), Image.Resampling.LANCZOS)
            center = left + card_width // 2
            sheet.paste(artwork, (center - artwork.width // 2, top + 12 + (143 - artwork.height) // 2), artwork)
            draw.text((center, top + 172), state["label"], font=caption, fill=ink, anchor="mt")
            draw.text((center, top + 199), state["id"], font=detail, fill=muted, anchor="mt")
        y += ((len(entries) + columns - 1) // columns) * (card_height + gap) + 12
    sheet.save(PACK / "contact-sheet.png", optimize=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--font", required=True, help="Path to a font with Simplified Chinese glyphs (TTF/TTC/OTF)")
    args = parser.parse_args()
    (PACK / "states").mkdir(exist_ok=True)
    states = export_images()
    manifest = {
        "character": {"id": "xingling", "name": TITLE, "sourceName": "星铃"},
        "defaultState": "idle",
        "sheet": "contact-sheet.png",
        "states": [state for state, _ in states],
    }
    (PACK / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    contact_sheet(states, args.font)


if __name__ == "__main__":
    main()
