# Contributing to Vizao

By participating, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Set up your workspace

Follow the [development guide](docs/development.md) to install dependencies and run the app. Check the [architecture notes](docs/architecture.md) before changing application or editor code. Follow the [Shape Packs guide](docs/shape-packs.md) when contributing a library element.

## Report bugs and suggest features

Use the GitHub bug form with reproduction steps, expected behavior, and your environment. Use the feature form to describe the problem and the outcome you need. Search existing issues first.

Report vulnerabilities through the [security policy](SECURITY.md). Keep tokens, credentials, personal data, and private configuration out of public issues, pull requests, screenshots, and logs.

## Submit a change

1. Fork the repository, then create a branch from `main` in your fork.
2. Keep the change focused and follow the TypeScript, React, and ESLint conventions in nearby files. Reuse existing components and preserve any established diagram model, coordinate conventions, and editing behavior.
3. Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`. GitHub Actions repeats the first three on every pull request. Update documentation when behavior or setup changes.
4. Open a pull request against `main` with a short description and the checks you ran.
