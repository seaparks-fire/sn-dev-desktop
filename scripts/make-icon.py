# Draws the app icon (a rounded square with "SN" and a small cursor bar). python3 scripts/make-icon.py
from PIL import Image, ImageDraw, ImageFont
import os

def icon(size):
    s = size / 256
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([8*s, 8*s, 248*s, 248*s], radius=52*s, fill=(19, 22, 28, 255), outline=(62, 207, 142, 255), width=max(1, int(10*s)))
    try:
        f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', int(104*s))
    except OSError:
        f = ImageFont.load_default()
    d.text((128*s, 120*s), 'SN', font=f, fill=(230, 232, 236, 255), anchor='mm')
    d.rounded_rectangle([70*s, 178*s, 186*s, 196*s], radius=9*s, fill=(62, 207, 142, 255))
    return img

root = os.path.join(os.path.dirname(__file__), '..')
big = icon(256)
big.save(os.path.join(root, 'build', 'icon.png'))
big.save(os.path.join(root, 'build', 'icon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
icon(64).save(os.path.join(root, 'src', 'renderer', 'icon.png'))
print('icons written')
