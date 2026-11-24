
import os
import re
from html import escape, unescape
from urllib.parse import urlsplit
from io import BytesIO

import reportlab
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    CondPageBreak,
    SimpleDocTemplate,
    Paragraph,
    Preformatted,
    Spacer,
    HRFlowable,
    Table,
    TableStyle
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


    # Convert Markdown links into clickable PDF hyperlinks.
    # Only allow ordinary HTTP and HTTPS destinations.
    def render_link(match):
        label = match.group(1)
        url = unescape(match.group(2))

        try:
            parsed = urlsplit(url)
        except ValueError:
            return match.group(0)

        if parsed.scheme.lower() not in ("http", "https"):
            return match.group(0)

        if not parsed.netloc:
            return match.group(0)

        safe_url = escape(url, quote=True)

        return (
            f'<link href="{safe_url}" color="#245a85">'
            f'<u>{label}</u>'
            f'</link>'
        )

    text = re.sub(
        r"\[([^\]\n]+)\]\((https?://[^\s)]+)\)",
        render_link,
        text,
        flags=re.IGNORECASE
    )


    return text

def split_markdown_table_row(line):
    """Split a simple Markdown table row into cells."""

    text = line.strip()

    if "|" not in text:
        return None

    if text.startswith("|"):
        text = text[1:]

    if text.endswith("|") and not text.endswith(r"\|"):
        text = text[:-1]

    cells = re.split(r"(?<!\\)\|", text)

    if len(cells) < 2:
        return None

    return [
        cell.strip().replace(r"\|", "|")
        for cell in cells
    ]

def create_conversation_pdf(title, messages, model_labels=None):
    """Build a readable PDF transcript with optional AI model attribution."""
    model_labels = model_labels or {}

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
            keepWithNext=1,
            fontName="ChatVera-Bold",
            fontSize=11,
            leading=16,
            spaceAfter=3,
            textColor=colors.HexColor("#204e50")
        ),
        "time": ParagraphStyle(
            "PDFTime",
            fontName="ChatVera",
            textColor=colors.HexColor("#6b7280"),
            fontSize=8,
            leading=12,
            spaceAfter=7,
            keepWithNext=1
        ),
        "model_badge": ParagraphStyle(
            "PDFModelBadge",
            fontName="ChatVera-Bold",
            fontSize=8,
            leading=11,
            textColor=colors.HexColor("#254860")
        ),
        "fallback_badge": ParagraphStyle(
            "PDFFallbackBadge",
            fontName="ChatVera",
            fontSize=8,
            leading=11,
            textColor=colors.HexColor("#805516")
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
            keepWithNext=1,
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


    styles["table_header"] = ParagraphStyle(
        "PDFTableHeader",
        fontName="ChatVera-Bold",
        fontSize=8,
        leading=12,
        textColor=colors.HexColor("#243746"),
        splitLongWords=1
    )

    styles["table_cell"] = ParagraphStyle(
        "PDFTableCell",
        fontName="ChatVera",
        fontSize=8,
        leading=12,
        textColor=colors.HexColor("#252525"),
        splitLongWords=1
    )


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


    def add_markdown_table(rows):
        """Create a formatted PDF table."""

        column_count = len(rows[0])
        column_width = document.width / column_count

        table_data = []

        for row_index, row in enumerate(rows):
            cell_style = (
                styles["table_header"]
                if row_index == 0
                else styles["table_cell"]
            )

            table_data.append([
                Paragraph(
                    inline_markdown(cell),
                    cell_style
                )
                for cell in row
            ])

        table = Table(
            table_data,
            colWidths=[column_width] * column_count,
            repeatRows=1,
            hAlign="LEFT"
        )

        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#dce8ef")),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [
                colors.white,
                colors.HexColor("#f5f7f9")
            ]),
            ("GRID", (0, 0), (-1, -1), 0.4,
             colors.HexColor("#cbd3d9")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 7),
            ("RIGHTPADDING", (0, 0), (-1, -1), 7),
            ("TOPPADDING", (0, 0), (-1, -1), 7),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ]))

        story.append(Spacer(1, 7))
        story.append(table)
        story.append(Spacer(1, 9))


    def add_code_block(code_lines):
        """Add one formatted code block to the PDF."""

        code_text = "\n".join(code_lines) or " "

        story.append(
            Preformatted(
                code_text,
                styles["code"],
                maxLineLength=78,
                splitChars=" /\\_-",
                newLineChars="    "
            )
        )

        story.append(Spacer(1, 6))

    for message_index, message in enumerate(messages):

        if message_index > 0:
            # Reserve room for the separator and next message header.
            story.append(CondPageBreak(95))

            story.append(
                HRFlowable(
                    width="100%",
                    thickness=0.5,
                    color=colors.HexColor("#dddddd")
                )
            )

            story.append(Spacer(1, 12))

        else:
            story.append(CondPageBreak(75))

        role = (
            "You"
            if message.get("role") == "user"
            else "AI"
        )

        status = message.get("status")

        if role == "You" and status in ("failed", "pending"):
            role += f" ({status})"

        story.append(
            Paragraph(escape(role + (f" [Exchange revision {message['exchange_revision']}]"
                                     if message.get("exchange_revision") else "") + (f" [Version {message['version_number']}]"
                                     if message.get("version_number") else "")), styles["role"])
        )

        story.append(
            Paragraph(
                escape(safe_text(message.get("version_created_at") or message.get("created_at"))),
                styles["time"]
            )
        )

        # A subtle printable badge, like the web app. Historical AI messages
        # without model metadata stay unlabeled; user messages never get it.
        model_id = message.get("ai_model_id") if role == "AI" else None
        if model_id:
            model_label = safe_text(model_labels.get(model_id, model_id))
            badge_cells = [
                Paragraph(escape(model_label), styles["model_badge"])
            ]
            badge_widths = [
                min(
                    240,
                    max(
                        70,
                        pdfmetrics.stringWidth(
                            model_label, "ChatVera-Bold", 8
                        ) + 18
                    )
                )
            ]
            is_fallback = (
                message.get("ai_preferred_model_id") is not None
                and message["ai_preferred_model_id"] != model_id
            )
            if is_fallback:
                badge_cells.append(
                    Paragraph("Backup response", styles["fallback_badge"])
                )
                badge_widths.append(103)

            badges = Table(
                [badge_cells], colWidths=badge_widths, hAlign="LEFT"
            )
            badge_style = [
                ("BACKGROUND", (0, 0), (0, 0), colors.HexColor("#eaf2f8")),
                ("BOX", (0, 0), (0, 0), 0.5, colors.HexColor("#cbdde9")),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ]
            if is_fallback:
                badge_style.extend([
                    ("BACKGROUND", (1, 0), (1, 0), colors.HexColor("#fff5e5")),
                    ("BOX", (1, 0), (1, 0), 0.5, colors.HexColor("#ecd8b3")),
                ])
            badges.setStyle(TableStyle(badge_style))
            story.append(badges)
            story.append(Spacer(1, 8))

        in_code = False
        code_lines = []

        lines = safe_text(message.get("content")).splitlines()
        skip_until = 0

        for line_index, line in enumerate(lines):

            if line_index < skip_until:
                continue

            # Detect Markdown code fences
            if line.strip().startswith("```"):

                if in_code:
                    add_code_block(code_lines)
                    code_lines = []

                in_code = not in_code
                continue

            # Collect code lines without losing indentation
            if in_code:
                code_lines.append(line.expandtabs(4))
                continue


            # Detect Markdown tables outside code blocks.
            if line_index + 1 < len(lines):

                header = split_markdown_table_row(line)
                separator = split_markdown_table_row(
                    lines[line_index + 1]
                )

                is_table = (
                    header is not None
                    and separator is not None
                    and len(header) == len(separator)
                    and all(
                        re.fullmatch(r":?-{3,}:?", cell)
                        for cell in separator
                    )
                )

                if is_table:
                    table_rows = [header]
                    next_index = line_index + 2

                    while next_index < len(lines):
                        row = split_markdown_table_row(
                            lines[next_index]
                        )

                        if row is None or len(row) != len(header):
                            break

                        table_rows.append(row)
                        next_index += 1

                    add_markdown_table(table_rows)

                    # Skip the Markdown table lines already rendered.
                    skip_until = next_index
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
        # Handle a code block with no closing fence
        if in_code:
            add_code_block(code_lines)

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
