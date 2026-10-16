
import os
import re
from html import escape
from io import BytesIO

import reportlab
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    SimpleDocTemplate,
    Paragraph,
    Preformatted,
    Spacer,
    HRFlowable
)


# Use fonts bundled with ReportLab
FONT_DIR = os.path.join(
    os.path.dirname(reportlab.__file__),
    "fonts"
)

for name, filename in [
    ("ChatVera", "Vera.ttf"),
    ("ChatVera-Bold", "VeraBd.ttf"),
    ("ChatVera-Italic", "VeraIt.ttf"),
    ("ChatVera-BoldItalic", "VeraBI.ttf"),
]:
    pdfmetrics.registerFont(
        TTFont(name, os.path.join(FONT_DIR, filename))
    )

pdfmetrics.registerFontFamily(
    "ChatVera",
    normal="ChatVera",
    bold="ChatVera-Bold",
    italic="ChatVera-Italic",
    boldItalic="ChatVera-BoldItalic"
)


def safe_text(value):
    text = str(value or "")

    return re.sub(
        r"[\x00-\x08\x0b\x0c\x0e-\x1f]",
        "",
        text
    )


def inline_markdown(value):
    text = escape(safe_text(value))

    # Basic inline Markdown
    text = re.sub(
        r"`([^`]+)`",
        r'<font color="#245a85">\1</font>',
        text
    )

    text = re.sub(
        r"\*\*(.+?)\*\*",
        r"<b>\1</b>",
        text
    )

    text = re.sub(
        r"(?<!\*)\*([^*]+)\*(?!\*)",
        r"<i>\1</i>",
        text
    )

    return text


def create_conversation_pdf(title, messages):

    output = BytesIO()
    page_width, _ = A4

    document = SimpleDocTemplate(
        output,
        pagesize=A4,
        leftMargin=45,
        rightMargin=45,
        topMargin=55,
        bottomMargin=50,
        title=safe_text(title),
        author="AI API Playground"
    )

    regular = {
        "fontName": "ChatVera",
        "textColor": colors.HexColor("#252525")
    }

    styles = {
        "title": ParagraphStyle(
            "PDFTitle",
            **regular,
            fontSize=18,
            leading=24,
            spaceAfter=9
        ),
        "role": ParagraphStyle(
            "PDFRole",
            fontName="ChatVera-Bold",
            fontSize=11,
            leading=16,
            spaceAfter=3,
            textColor=colors.HexColor("#204e50")
        ),
        "time": ParagraphStyle(
            "PDFTime",
            **regular,
            fontSize=8,
            leading=12,
            spaceAfter=7
        ),
        "body": ParagraphStyle(
            "PDFBody",
            **regular,
            fontSize=9.5,
            leading=15,
            spaceAfter=6,
            splitLongWords=1
        ),
        "heading": ParagraphStyle(
            "PDFHeading",
            fontName="ChatVera-Bold",
            fontSize=11,
            leading=16,
            spaceBefore=8,
            spaceAfter=4
        ),
        "code": ParagraphStyle(
            "PDFCode",
            fontName="Courier",
            fontSize=8,
            leading=11,
            leftIndent=9,
            rightIndent=6,
            spaceAfter=0,
            backColor=colors.HexColor("#f1f3f5")
        )
    }

    story = [
        Paragraph(
            escape(safe_text(title)),
            styles["title"]
        ),
        Paragraph(
            "Exported from AI API Playground",
            styles["time"]
        ),
        HRFlowable(
            width="100%",
            thickness=1,
            color=colors.HexColor("#dddddd")
        ),
        Spacer(1, 12)
    ]

    for message in messages:

        role = (
            "You"
            if message.get("role") == "user"
            else "AI"
        )

        status = message.get("status")

        if role == "You" and status in ("failed", "pending"):
            role += f" ({status})"

        story.append(
            Paragraph(escape(role), styles["role"])
        )

        story.append(
            Paragraph(
                escape(safe_text(message.get("created_at"))),
                styles["time"]
            )
        )

        in_code = False

        for line in safe_text(message.get("content")).splitlines():

            # Detect Markdown code fences
            if line.strip().startswith("```"):
                in_code = not in_code

                if not in_code:
                    story.append(Spacer(1, 6))

                continue

            # Preserve code indentation
            if in_code:
                story.append(
                    Preformatted(
                        line.expandtabs(4) or " ",
                        styles["code"],
                        maxLineLength=78,
                        splitChars=" /\\_-"
                    )
                )
                continue

            # Blank line
            if not line.strip():
                story.append(Spacer(1, 5))
                continue

            # Markdown headings
            heading = re.match(
                r"^#{1,6}\s+(.+)$",
                line
            )

            if heading:
                story.append(
                    Paragraph(
                        inline_markdown(heading.group(1)),
                        styles["heading"]
                    )
                )

            # Bullet lists
            elif re.match(r"^\s*[-*+]\s+", line):
                item = re.sub(
                    r"^\s*[-*+]\s+",
                    "",
                    line
                )

                story.append(
                    Paragraph(
                        "&#8226; " + inline_markdown(item),
                        styles["body"]
                    )
                )

            # Numbered lists
            elif re.match(r"^\s*\d+[.)]\s+", line):
                story.append(
                    Paragraph(
                        inline_markdown(line.strip()),
                        styles["body"]
                    )
                )

            # Ordinary paragraphs
            else:
                story.append(
                    Paragraph(
                        inline_markdown(line),
                        styles["body"]
                    )
                )

        # Separator between messages
        story.append(Spacer(1, 10))

        story.append(
            HRFlowable(
                width="100%",
                thickness=0.5,
                color=colors.HexColor("#dddddd")
            )
        )

        story.append(Spacer(1, 12))

    # Footer with page numbers
    def add_footer(canvas, doc):
        canvas.saveState()

        canvas.setFont("ChatVera", 8)
        canvas.setFillColor(
            colors.HexColor("#777777")
        )

        canvas.drawString(
            45,
            28,
            "AI API Playground"
        )

        canvas.drawRightString(
            page_width - 45,
            28,
            f"Page {doc.page}"
        )

        canvas.restoreState()

    document.build(
        story,
        onFirstPage=add_footer,
        onLaterPages=add_footer
    )

    output.seek(0)

    return output
