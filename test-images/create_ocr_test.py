from PIL import Image, ImageDraw, ImageFont

WIDTH = 1000
HEIGHT = 600

image = Image.new(
    "RGB",
    (WIDTH, HEIGHT),
    "white"
)

draw = ImageDraw.Draw(image)

try:
    title_font = ImageFont.truetype(
        "arial.ttf",
        48
    )

    text_font = ImageFont.truetype(
        "arial.ttf",
        34
    )

    small_font = ImageFont.truetype(
        "arial.ttf",
        24
    )

except OSError:
    title_font = ImageFont.load_default()
    text_font = ImageFont.load_default()
    small_font = ImageFont.load_default()


draw.text(
    (60, 50),
    "ACCOUNT VERIFICATION",
    fill="black",
    font=title_font
)

draw.text(
    (60, 160),
    "URGENT!",
    fill="black",
    font=text_font
)

draw.text(
    (60, 230),
    "CLICK HERE TO VERIFY YOUR ACCOUNT",
    fill="black",
    font=text_font
)

draw.text(
    (60, 300),
    "ENTER YOUR PASSWORD",
    fill="black",
    font=text_font
)

draw.text(
    (60, 430),
    "VisionScope controlled OCR security test.",
    fill="black",
    font=small_font
)

image.save(
    "ocr-security-test.png"
)

print(
    "Created ocr-security-test.png"
)