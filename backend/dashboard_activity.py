"""Presentation-only calendar placement for the existing UTC heatmap entries."""
from calendar import month_abbr, month_name
from datetime import date, timedelta


def activity_months(days):
    """Group supplied days without adding, dropping, sorting or changing metrics.

    Each month starts at its first visible Monday-based week. CSS grid leaves
    out-of-window positions empty; they are never represented as activity days.
    """
    months = []
    for day in days:
        current = date.fromisoformat(day["date"])
        key = current.strftime("%Y-%m")
        if not months or months[-1]["key"] != key:
            week_start = current - timedelta(days=current.weekday())
            months.append({
                "key": key, "label": month_abbr[current.month],
                "year": current.year,
                "name": f"{month_name[current.month]} {current.year}",
                "days": [], "weeks": 0,
            })
        week = (current - week_start).days // 7 + 1
        months[-1]["weeks"] = week
        months[-1]["days"].append({
            "day": day, "row": current.weekday() + 1, "column": week,
            "label": current.strftime("%A, %d %B %Y") + " · UTC",
        })
    return months
