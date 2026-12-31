# 生成应用图标与启动图（CI 与本地通用）：PWA 图标 + Capacitor 资源
from PIL import Image, ImageDraw
import os

def draw_book(d, s):
    """在 (s x s) 归一化坐标系上画书本图形"""
    book = [int(112*s), int(150*s), int(400*s), int(386*s)]
    d.rounded_rectangle(book, radius=int(34*s), fill=(255,255,255,235))
    d.rounded_rectangle([int(136*s), int(174*s), int(376*s), int(362*s)], radius=int(20*s), fill=(231,247,239,255))
    d.line([(int(256*s),int(186*s)),(int(256*s),int(350*s))], fill=(34,160,107,90), width=max(2,int(5*s)))
    for yy, ww in [(212,88),(252,88),(292,60)]:
        d.rounded_rectangle([int(158*s),int(yy*s),int((158+ww)*s),int((yy+14)*s)], radius=int(7*s), fill=(34,160,107,210))
        d.rounded_rectangle([int(270*s),int(yy*s),int((270+ww)*s),int((yy+14)*s)], radius=int(7*s), fill=(34,160,107,210))
    cx, cy, cr = int(384*s), int(140*s), int(58*s)
    d.ellipse([cx-cr, cy-cr, cx+cr, cy+cr], fill=(240,138,46,255))
    d.line([(int(cx-24*s),int(cy)),(int(cx-6*s),int(cy+18*s)),(int(cx+26*s),int(cy-18*s))], fill=(255,255,255,255), width=max(3,int(13*s)), joint='curve')

def make_icon(size, maskable=False):
    img = Image.new('RGBA', (size, size), (0,0,0,0))
    d = ImageDraw.Draw(img)
    pad = 0 if maskable else int(size*0.04)
    box = [pad, pad, size-pad, size-pad]
    r = 0 if maskable else int(size*0.22)
    for y in range(pad, size-pad):
        t = (y-pad)/max(1,(size-2*pad))
        col = (int(46-18*t), int(182-22*t), int(122-18*t), 255)
        d.line([(pad,y),(size-pad,y)], fill=col)
    if r:
        mask = Image.new('L',(size,size),0)
        md = ImageDraw.Draw(mask)
        md.rounded_rectangle(box, radius=r, fill=255)
        img.putalpha(mask)
    d = ImageDraw.Draw(img)
    draw_book(d, size / 512.0)
    return img

def make_assets_icon():
    """Capacitor 启动图标：纯色方形底 1024（无透明，避免图标检查失败）"""
    img = Image.new('RGB', (1024, 1024), (234, 247, 240))
    d = ImageDraw.Draw(img)
    draw_book(d, 2.0)
    return img

def make_splash():
    """启动图 2732x2732：浅绿底 + 居中图标"""
    splash = Image.new('RGB', (2732, 2732), (234, 247, 240))
    icon = make_assets_icon().resize((768, 768), Image.LANCZOS)
    splash.paste(icon, ((2732-768)//2, (2732-768)//2))
    return splash

os.makedirs('icons', exist_ok=True)
os.makedirs('assets', exist_ok=True)
make_icon(192).save('icons/icon-192.png')
make_icon(512).save('icons/icon-512.png')
make_icon(512, maskable=True).save('icons/icon-maskable-512.png')
make_icon(180).save('icons/apple-touch-icon.png')
make_assets_icon().save('assets/icon.png')
make_splash().save('assets/splash.png')
print('icons & capacitor assets generated')
