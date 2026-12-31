# Security Policy

## Local-First Design

- The **mcptrim** web app runs 100% inside your browser memory and makes **zero network requests**.
- The CLI never uploads payloads, telemetry, or tokens anywhere.
- `mcptrim inspect --url` and `--cmd` only connect to the exact endpoint or local subprocess you specify.

## Reporting a Vulnerability

Please do not disclose security vulnerabilities in public GitHub issues. Report them privately using GitHub Security Advisories on the `Denowen/mcptrim` repository.
