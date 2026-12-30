# Changelog

This file records notable changes to Vizao.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and releases use [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Initial development, contribution, security, and self-hosting documentation.
- GitHub forms for bug reports and feature requests and a pull request template.
- `npm run mcp:setup`, `mcp:renew`, `mcp:rotate` and `mcp:doctor` to configure, extend, replace and diagnose the local MCP token. Tokens last 90 days by default, adjustable from 1 to 365 with `--days`.
- Server log notice when the local MCP token has expired or expires in less than 7 days.

### Changed

- Renamed the project to Vizao and set `vizao.com.br` as its website.

### Fixed

- Opening a diagram shows all its visible cards at up to 100% zoom instead of the zoom and position it was last saved with.
- Wrapping cards in a container reserves room above connections that would cross its title again, so existing connections keep their paths.
- The point where two connections leave a shared stub no longer counts as a warning, which made the Assistant pick ports that crossed other connections.
