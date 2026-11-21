"""Prepare Vercel's public static output without changing Flask's local assets."""
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[1]
SOURCE_STATIC = ROOT / "static"
PUBLIC_STATIC = ROOT / "public" / "static"


def sync_static(source: Path = SOURCE_STATIC, destination: Path = PUBLIC_STATIC) -> int:
    """Replace the deployment copy with the current Flask static directory."""
    source = Path(source)
    destination = Path(destination)

    if not source.is_dir():
        raise FileNotFoundError(f"Flask static directory was not found: {source}")

    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        if destination.is_dir() and not destination.is_symlink():
            shutil.rmtree(destination)
        else:
            destination.unlink()

    shutil.copytree(source, destination)
    return sum(1 for path in destination.rglob("*") if path.is_file())


if __name__ == "__main__":
    count = sync_static()
    print(f"Prepared {count} static files in {PUBLIC_STATIC.relative_to(ROOT)}")
