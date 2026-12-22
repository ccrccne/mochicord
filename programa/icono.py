# Dibuja el ícono de Mochicord: una burbuja de chat con orejas de gatito, en morado oscuro.
import pathlib
from PIL import Image, ImageDraw, ImageFilter

K = 4
N = 512 * K
AQUI = pathlib.Path(__file__).parent
s = lambda *v: [x * K for x in v]


def degradado(arriba, abajo):
    tira = Image.new("RGB", (1, 256))
    for y in range(256):
        tira.putpixel((0, y), tuple(round(a + (b - a) * y / 255) for a, b in zip(arriba, abajo)))
    return tira.resize((N, N), Image.BICUBIC).convert("RGBA")


def redondo(d, puntos, radio, color):
    """Polígono con esquinas redondas."""
    p = [(x * K, y * K) for x, y in puntos]
    d.polygon(p, fill=color)
    d.line(p + p[:2], fill=color, width=radio * 2 * K, joint="curve")


def cara(im):
    d = ImageDraw.Draw(im)
    redondo(d, [(142, 142), (139, 188), (180, 166)], 8, "#7E57C2")
    redondo(d, [(370, 142), (373, 188), (332, 166)], 8, "#7E57C2")
    OSCURO = "#2A1550"
    for x in (186, 326):
        d.ellipse(s(x - 25, 226, x + 25, 286), fill=OSCURO)
        d.ellipse(s(x - 14, 234, x + 6, 256), fill="#FFFFFF")
    for x in (134, 378):
        d.ellipse(s(x - 24, 286, x + 24, 312), fill="#E58BD0")
    d.arc(s(224, 276, 258, 312), 0, 180, fill=OSCURO, width=9 * K)
    d.arc(s(254, 276, 288, 312), 0, 180, fill=OSCURO, width=9 * K)


fondo = Image.new("L", (N, N), 0)
ImageDraw.Draw(fondo).rounded_rectangle(s(12, 12, 500, 500), 116 * K, fill=255)
im = Image.new("RGBA", (N, N), (0, 0, 0, 0))
im.paste(degradado((74, 44, 122), (31, 16, 58)), (0, 0), fondo)

gato = Image.new("L", (N, N), 0)
d = ImageDraw.Draw(gato)
redondo(d, [(128, 118), (122, 232), (222, 172)], 16, 255)
redondo(d, [(384, 118), (390, 232), (290, 172)], 16, 255)
d.rounded_rectangle(s(88, 150, 424, 376), 108 * K, fill=255)
redondo(d, [(150, 350), (232, 364), (152, 424)], 12, 255)

sombra = Image.new("RGBA", (N, N), (14, 5, 32, 0))
sombra.putalpha(gato.filter(ImageFilter.GaussianBlur(14 * K)).point(lambda v: v * 6 // 10))
im.paste(sombra, (0, 0), Image.composite(sombra.getchannel("A"), Image.new("L", (N, N), 0), fondo))
im.paste(degradado((226, 208, 255), (160, 124, 224)), (0, 0), gato)

cara(im)
solo = Image.new("RGBA", (N, N), (0, 0, 0, 0))
solo.paste(degradado((226, 208, 255), (160, 124, 224)), (0, 0), gato)
cara(solo)
solo.crop(s(72, 88, 440, 456)).resize((224, 224), Image.LANCZOS).save(AQUI / "gato.png")

im = im.resize((512, 512), Image.LANCZOS)
im.resize((256, 256), Image.LANCZOS).save(AQUI / "icono.png")
im.save(AQUI / "icono.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
