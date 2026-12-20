# testdata — Synthetic Verification Samples

> 中文说明：[README.md](README.md)

This directory contains two lightweight, copyright-free synthetic test files to verify PDF and EPUB pipelines after deploying Comic Reader:

| File | Description | Endpoints |
|---|---|---|
| `sample-reader-test.pdf` | 3-page synthetic PDF | `GET /api/comic/:id/file` (Range), cover generation, progress sync |
| `sample-reader-test.epub` | 2-chapter Simplified Chinese synthetic EPUB | `GET /api/comic/:id/epub/toc`, `/epub/chapter/:index`, annotations |

## Usage

1. Copy the samples into your comics or novels directory (for large files or encrypted PDFs, supply your own legally obtained test files).
2. Trigger a library scan and verify TOC parsing, page turns, annotations, and progress persistence.
