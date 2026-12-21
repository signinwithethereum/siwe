<img width="9800" height="5400" alt="siwe-banner-simple" src="https://github.com/user-attachments/assets/ab4fbb91-0c25-43e0-8b88-a73aefad46e3" />

# Sign in with Ethereum

Sign in with Ethereum (SIWE) describes how Ethereum accounts authenticate with
off-chain services by signing a standard message format parameterized by scope,
session details, and security mechanisms (e.g., a nonce). The goals of this
specification are to provide a self-custodied alternative to centralized
identity providers, improve interoperability across off-chain services for
Ethereum-based authentication, and provide wallet vendors a consistent
machine-readable message format to achieve improved user experiences and
consent management.

[Report a security vulnerability privately](SECURITY.md).

<!-- ## Quickstart Examples -->
<!---->
<!-- To try it out locally, check out these examples: -->
<!---->
<!-- -   [Node](https://github.com/signinwithethereum/siwe-quickstart/tree/main/00_print) -->
<!-- -   [Frontend](https://github.com/signinwithethereum/siwe-quickstart/tree/main/01_frontend) -->
<!-- -   [Backend](https://github.com/signinwithethereum/siwe-quickstart/tree/main/02_backend) -->
<!-- -   [End to end](https://github.com/signinwithethereum/siwe-quickstart/tree/main/03_complete_app) -->
<!-- -   [Sign in with Ethereum Notepad](https://github.com/signinwithethereum/siwe-notepad) -->

## Motivation

When signing in to popular non-blockchain services today, users will typically
use identity providers (IdPs) that are centralized entities with ultimate
control over users' identifiers, for example, large internet companies and email
providers. Incentives are often misaligned between these parties. Sign-In with
Ethereum offers a new self-custodial option for users who wish to assume more
control and responsibility over their own digital identity.

Already, many services support workflows to authenticate Ethereum accounts using
message signing, such as to establish a cookie-based web session which can
manage privileged metadata about the authenticating address. This is an
opportunity to standardize the sign-in workflow and improve interoperability
across existing services, while also providing wallet vendors a reliable method
to identify signing requests as Sign in with Ethereum requests for improved UX.

## Specification

Specification can be found [here](/packages/spec/erc-4361.md).

## Disclaimer

Our TypeScript library for Sign in with Ethereum has not yet undergone a formal security
audit. We welcome continued feedback on the usability, architecture, and security
of this implementation.

## Mono Repo Install and Build

Run `pnpm install` to install dependencies, then `pnpm run build` to build the library.
Development can occur on the `packages/*` level with tests being run on each package itself.

To run all tests: `pnpm run test`
