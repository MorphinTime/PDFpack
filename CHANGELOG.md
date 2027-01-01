# Changelog

This changelog follows the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.

Releases for this repository are created automatically by [`.github/workflows/release.yml`](.github/workflows/release.yml) using GitHub's generated release notes. This file summarizes recent releases from the repository's actual GitHub Releases (`v2.15.0` through `v2.17.10`) and links to GitHub for the full release history (104 releases total starting at [`v1.0.0`](https://github.com/MorphinTime/PDFpack/releases/tag/v1.0.0) on 2026-12-22).

For complete, commit-by-commit diffs and older release entries, see the [GitHub Releases page](https://github.com/MorphinTime/PDFpack/releases). Some earlier releases (for example, [`v2.13.0`](https://github.com/MorphinTime/PDFpack/releases/tag/v2.13.0) and [`v2.13.1`](https://github.com/MorphinTime/PDFpack/releases/tag/v2.13.1)) only contain a compare link on GitHub without bulleted notes.

## [Unreleased]

### Added

- Repository governance and contributor documentation (`CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `CODE_OF_CONDUCT.md`), GitHub issue forms and pull request template, `.editorconfig`, and `.gitattributes`.

## [v2.17.10] - 2027-01-01

- Updated password reset guide, PostgreSQL cutover checklist, docs index, and frontend README ([#62](https://github.com/MorphinTime/PDFpack/pull/62)).

## [v2.17.9] - 2027-01-01

- Rewrote `pdfpack_guide.md` as a concise user guide ([#61](https://github.com/MorphinTime/PDFpack/pull/61)).

## [v2.17.8] - 2027-01-01

- Updated `DESIGN.md` to match current CSS and components ([#60](https://github.com/MorphinTime/PDFpack/pull/60)).

## [v2.17.7] - 2027-01-01

- Updated `Architecture.md` to match current codebase ([#59](https://github.com/MorphinTime/PDFpack/pull/59)).

## [v2.17.6] - 2027-01-01

- Refreshed `README.md` to match current codebase ([#58](https://github.com/MorphinTime/PDFpack/pull/58)).

## [v2.17.5] - 2027-01-01

- Renamed `Docs/` to `docs/` and added docs index ([#57](https://github.com/MorphinTime/PDFpack/pull/57)).

## [v2.17.4] - 2027-01-01

- Removed 8 conclusively unused scripts and public assets ([#56](https://github.com/MorphinTime/PDFpack/pull/56)).

## [v2.17.3] - 2027-01-01

- Fixed audit log search to match visible fields only with phrase ranking and prevent chip count flash ([#55](https://github.com/MorphinTime/PDFpack/pull/55)).

## [v2.17.2] - 2027-01-01

- Resolved 9 audit log QA failures ([#54](https://github.com/MorphinTime/PDFpack/pull/54)).

## [v2.17.1] - 2027-01-01

- Included `admin.workspace.*` events in the Workspaces audit filter chip ([#53](https://github.com/MorphinTime/PDFpack/pull/53)).

## [v2.17.0] - 2027-01-01

- Redesigned admin audit log UI ([#52](https://github.com/MorphinTime/PDFpack/pull/52)).

## [v2.16.2] - 2027-01-01

- Bounded admin audit log panel to viewport height with internal scrolling ([#51](https://github.com/MorphinTime/PDFpack/pull/51)).

## [v2.16.1] - 2027-01-01

- Fixed text drag selection ref and added colour/export unit tests ([#50](https://github.com/MorphinTime/PDFpack/pull/50)).

## [v2.16.0] - 2027-01-01

- Merged text selector into pointer tool and wired markup colour ([#49](https://github.com/MorphinTime/PDFpack/pull/49)).

## [v2.15.4] - 2027-01-01

- Aligned user guide wording with requested flow ([#48](https://github.com/MorphinTime/PDFpack/pull/48)).

## [v2.15.3] - 2027-01-01

- Clarified search step order and default cover wording in user guide ([#47](https://github.com/MorphinTime/PDFpack/pull/47)).

## [v2.15.2] - 2027-01-01

- Clarified labels, scope wording, cover page toggle text, and help title in user guide ([#46](https://github.com/MorphinTime/PDFpack/pull/46)).

## [v2.15.1] - 2027-01-01

- Removed duplicate PDF scope strip from PR #44 ([#45](https://github.com/MorphinTime/PDFpack/pull/45)).

## [v2.15.0] - 2027-01-01

- Added reopenable PDF scope strip before Export ([#44](https://github.com/MorphinTime/PDFpack/pull/44)).

## Older releases

Releases from [`v1.0.0`](https://github.com/MorphinTime/PDFpack/releases/tag/v1.0.0) (2026-12-22) through [`v2.14.12`](https://github.com/MorphinTime/PDFpack/releases/tag/v2.14.12) (2027-01-01) are not individually copied here. Browse all tags and release notes on [GitHub Releases](https://github.com/MorphinTime/PDFpack/releases).

[Unreleased]: https://github.com/MorphinTime/PDFpack/compare/v2.17.10...HEAD
[v2.17.10]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.10
[v2.17.9]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.9
[v2.17.8]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.8
[v2.17.7]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.7
[v2.17.6]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.6
[v2.17.5]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.5
[v2.17.4]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.4
[v2.17.3]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.3
[v2.17.2]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.2
[v2.17.1]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.1
[v2.17.0]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.0
[v2.16.2]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.16.2
[v2.16.1]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.16.1
[v2.16.0]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.16.0
[v2.15.4]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.15.4
[v2.15.3]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.15.3
[v2.15.2]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.15.2
[v2.15.1]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.15.1
[v2.15.0]: https://github.com/MorphinTime/PDFpack/releases/tag/v2.15.0
