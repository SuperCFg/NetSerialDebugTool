from PIL import Image, ImageDraw

S = 4
W = 1024 * S

img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)

def s(value):
    return int(round(value * S))

# Outer chassis
draw.rounded_rectangle((s(24), s(24), s(1000), s(1000)), radius=s(210), fill="#0A1120")
draw.rounded_rectangle((s(24), s(24), s(1000), s(1000)), radius=s(210), outline="#26365C", width=s(6))

# Inner display panel
draw.rounded_rectangle((s(74), s(74), s(950), s(950)), radius=s(164), fill="#111C33")
draw.rounded_rectangle((s(74), s(74), s(950), s(950)), radius=s(164), outline="#1D2B49", width=s(4))

# Receive arrow, rightward
rx = "#5EEAD4"
draw.rounded_rectangle((s(235), s(338), s(676), s(402)), radius=s(32), fill=rx)
draw.polygon([(s(654), s(295)), (s(790), s(370)), (s(654), s(445))], fill=rx)

# Transmit arrow, leftward
tx = "#93B4FF"
draw.rounded_rectangle((s(348), s(588), s(789), s(652)), radius=s(32), fill=tx)
draw.polygon([(s(370), s(545)), (s(234), s(620)), (s(370), s(695))], fill=tx)

# Activity dots between the two directions
for x, color in ((470, "#2B3B5C"), (512, "#2B3B5C"), (554, "#2B3B5C")):
    draw.ellipse((s(x - 7), s(503), s(x + 7), s(517)), fill=color)

img = img.resize((1024, 1024), Image.LANCZOS)
img.save("build/appicon.png")
print("wrote build/appicon.png")