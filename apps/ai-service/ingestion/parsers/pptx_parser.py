"""Read slide text from an OOXML package in presentation order."""

from pathlib import PurePosixPath
import re
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile

from ..schema import FileType, IngestResult, PageContent

P = "http://schemas.openxmlformats.org/presentationml/2006/main"
A = "http://schemas.openxmlformats.org/drawingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
MAX_XML_BYTES = 4 * 1024 * 1024
MAX_SLIDES = 1000
MAX_SLIDE_BYTES = 64 * 1024 * 1024


def read_xml(archive, name, remaining=MAX_XML_BYTES):
    limit = min(MAX_XML_BYTES, remaining)
    with archive.open(name) as member:
        data = member.read(limit + 1)
    if len(data) > limit:
        raise ValueError("PowerPoint XML exceeds the extraction limit.")
    if re.search(br"<!\s*(?:DOCTYPE|ENTITY)", data.replace(b"\0", b""), re.I):
        raise ValueError("PowerPoint XML cannot declare a DTD or an entity.")
    return ElementTree.fromstring(data), len(data)


def parse_pptx(file_path: str, filename: str) -> IngestResult:
    pages = []
    try:
        with ZipFile(file_path) as archive:
            presentation, _ = read_xml(archive, "ppt/presentation.xml")
            if presentation.tag != f"{{{P}}}presentation":
                raise ValueError("Invalid PowerPoint presentation.")
            rels, _ = read_xml(archive, "ppt/_rels/presentation.xml.rels")
            targets = {
                entry.attrib["Id"]: entry.attrib["Target"]
                for entry in rels if entry.get("Type") == R + "/slide"
                and entry.get("TargetMode") != "External"
            }
            ids = presentation.findall(f"./{{{P}}}sldIdLst/{{{P}}}sldId")
            if len(ids) > MAX_SLIDES:
                raise ValueError("Presentation exceeds the 1,000 slide limit.")
            budget = MAX_SLIDE_BYTES
            for page_num, slide_id in enumerate(ids, 1):
                target = targets[slide_id.attrib[f"{{{R}}}id"]]
                name = target[1:] if target.startswith("/") else str(PurePosixPath("ppt") / target)
                if not re.fullmatch(r"ppt/slides/[^/\\]+\.xml", name):
                    raise ValueError("Invalid PowerPoint slide target.")
                slide, size = read_xml(archive, name, budget)
                budget -= size
                if slide.tag != f"{{{P}}}sld":
                    raise ValueError("Invalid PowerPoint slide.")
                if slide.get("show") in {"0", "false"}:
                    continue
                paragraphs = [
                    "".join(node.text or "" for node in paragraph.iter(f"{{{A}}}t")).strip()
                    for paragraph in slide.iter(f"{{{A}}}p")
                ]
                text = "\n".join(filter(None, paragraphs))
                if text:
                    pages.append(PageContent(page_num=page_num, text=text))
    except (BadZipFile, KeyError, ElementTree.ParseError, RuntimeError) as error:
        raise ValueError("Invalid PowerPoint presentation.") from error
    return IngestResult(
        filename=filename, file_type=FileType.PPTX, pages=pages,
        is_scanned_or_empty=not pages, warning=None if pages else "No visible slide text found.",
    )
