# Dibuja a la mascota de Mochicord, un slime tipo mochi, suelta (slime.png) y como ícono en morado oscuro.
import pathlib
from PIL import Image, ImageChops, ImageDraw, ImageFilter

K = 4
N = 512 * K
AQUI = pathlib.Path(__file__).parent
s = lambda *v: [x * K for x in v]


def degradado(arriba, abajo):
    tira = Image.new("RGB", (1, 256))
    for y in range(256):
        tira.putpixel((0, y), tuple(round(a + (b - a) * y / 255) for a, b in zip(arriba, abajo)))
    return tira.resize((N, N), Image.BICUBIC).convert("RGBA")


def curva(inicio, *tramos):
    puntos, a = [], inicio
    for b, c, d in tramos:
        for i in range(61):
            t = i / 60
            puntos.append(tuple(K * ((1 - t) ** 3 * p + 3 * (1 - t) ** 2 * t * q + 3 * (1 - t) * t * t * r + t ** 3 * u) for p, q, r, u in zip(a, b, c, d)))
        a = d
    return puntos


def mascara(dibujar, borroso=0):
    m = Image.new("L", (N, N), 0)
    dibujar(ImageDraw.Draw(m))
    return m.filter(ImageFilter.GaussianBlur(borroso * K)) if borroso else m


def pintar(im, color, forma, fuerza=1.0):
    capa = Image.new("RGBA", (N, N), color)
    capa.putalpha(forma.point(lambda v: round(v * fuerza)))
    im.alpha_composite(capa)


# Cuerpo de gota blandita, con la puntita doblada y la base aplastada como un mochi.
CUERPO = curva((292, 62),
               ((262, 66), (240, 92), (226, 124)), ((206, 166), (132, 178), (92, 262)),
               ((54, 340), (44, 446), (142, 456)), ((214, 464), (298, 464), (370, 456)),
               ((468, 446), (458, 340), (420, 262)), ((384, 186), (318, 172), (302, 126)),
               ((296, 106), (300, 86), (308, 76)), ((314, 66), (304, 60), (292, 62)))


def slime(despierto=True):
    im = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    forma = mascara(lambda d: d.polygon(CUERPO, fill=255))
    dentro = lambda m: ImageChops.multiply(m, forma)
    im.paste(degradado((236, 220, 255), (146, 104, 222)), (0, 0), forma)
    # Borde oscuro y luz de abajo, para que parezca gelatina.
    borde = ImageChops.subtract(forma, forma.filter(ImageFilter.GaussianBlur(20 * K)).point(lambda v: max(0, v * 2 - 255)))
    pintar(im, "#6B3FC0", dentro(borde), 0.55)
    pintar(im, "#F6C8FF", dentro(mascara(lambda d: d.ellipse(s(130, 392, 382, 470), fill=255), 16)), 0.6)
    # Burbujitas por dentro.
    for x, y, r in ((116, 392, 13), (146, 424, 8), (398, 352, 11), (374, 410, 15), (412, 392, 6), (330, 214, 8)):
        pintar(im, "#FFFFFF", dentro(mascara(lambda d: d.ellipse(s(x - r, y - r, x + r, y + r), fill=255))), 0.38)
    # Brillos.
    pintar(im, "#FFFFFF", mascara(lambda d: d.polygon(curva((122, 292), ((130, 248), (168, 214), (206, 204)), ((224, 200), (226, 218), (212, 226)), ((180, 242), (158, 268), (148, 300)), ((142, 316), (118, 312), (122, 292))), fill=255), 2), 0.85)
    pintar(im, "#FFFFFF", mascara(lambda d: d.ellipse(s(262, 90, 278, 116), fill=255), 2), 0.8)
    d = ImageDraw.Draw(im)
    OSCURO = "#2A1550"
    for x in (186, 326):
        if not despierto:
            d.arc(s(x - 25, 312, x + 25, 350), 20, 160, fill=OSCURO, width=9 * K)
            continue
        d.ellipse(s(x - 25, 300, x + 25, 362), fill=OSCURO)
        d.ellipse(s(x - 15, 308, x + 7, 332), fill="#FFFFFF")
        d.ellipse(s(x + 3, 338, x + 13, 349), fill="#B79AF0")
    for x in (134, 378):
        pintar(im, "#F07CC6", mascara(lambda d: d.ellipse(s(x - 28, 356, x + 28, 386), fill=255), 3), 0.75)
    d = ImageDraw.Draw(im)
    d.pieslice(s(234, 336, 278, 384), 0, 180, fill=OSCURO)
    d.pieslice(s(245, 362, 267, 382), 180, 360, fill="#F07CC6")
    d.ellipse(s(245, 364, 267, 380), fill="#F07CC6")
    return im


suelto = slime()
for nombre, dibujo in (("slime", suelto), ("slime-parpadeo", slime(False))):
    dibujo.crop(s(48, 48, 464, 464)).resize((224, 224), Image.LANCZOS).save(AQUI / f"{nombre}.png")

fondo = mascara(lambda d: d.rounded_rectangle(s(12, 12, 500, 500), 116 * K, fill=255))
im = Image.new("RGBA", (N, N), (0, 0, 0, 0))
im.paste(degradado((74, 44, 122), (31, 16, 58)), (0, 0), fondo)
pintar(im, "#9A6CF0", ImageChops.multiply(fondo, mascara(lambda d: d.ellipse(s(90, 110, 422, 440), fill=255), 40)), 0.5)
chico = suelto.resize((N * 86 // 100, N * 86 // 100), Image.LANCZOS)
im.alpha_composite(chico, ((N - chico.width) // 2, 30 * K))
im = im.resize((512, 512), Image.LANCZOS)
im.resize((256, 256), Image.LANCZOS).save(AQUI / "icono.png")
im.save(AQUI / "icono.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
