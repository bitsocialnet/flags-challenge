[![Coverage](https://img.shields.io/endpoint?url=https://bitsocialnet.github.io/flags-challenge/badges/coverage.json)](https://github.com/bitsocialnet/flags-challenge/blob/master/scripts/write-coverage-badge.mjs)

# @bitsocial/flags-challenge

Verified flag issuer challenge for Bitsocial communities and clients.

This package runs on a Bitsocial community owner node as a challenge. It is not specific to 5chan: any Bitsocial client can use the same challenge pattern with its own issuer service, namespace, and flag profile. The first bundled profile is the 5chan profile. Country flags are issued by `flags.5chan.app`; `/pol/` memeflags and `/mlp/` pony flags are validated as board-choice flairs without an issuer iframe.

For issuer-verified country flags, the challenge writes two pieces of data:

- immutable comment data under a client namespace such as `comment["5chan"]`;
- a compatibility mirror under `commentUpdate.author.community.flairs`, so clients that already render author flairs can show the same flag.

For `/pol/` memeflags and `/mlp/` pony flags, clients should publish the selected flag as normal comment flair data. The challenge validates that the requested family is allowed and that the code is known, then accepts the publication without contacting the issuer service. A memeflag or pony flag sent only as a challenge answer is ignored, because it would not appear on the comment.

The namespace is configurable. For example, a future Seedit profile could write to `comment["seedit"]` while using its own issuer and flag metadata.

## Installation

Run this on the Bitsocial node that owns the community:

```bash
bitsocial challenge install @bitsocial/flags-challenge
```

## Configuration

Requires `@pkcprotocol/pkc-js` 0.0.171 or later and Node.js 22.19.0 or later.

Add the challenge to the community's `settings.challenges`. `allowedFlags` and `requireFlag` must both be set in `options` and listed in `publicOptions`:

```js
[
  {
    name: "@bitsocial/flags-challenge",
    options: {
      allowedFlags: "country,pol,pony",
      requireFlag: "false",
    },
    publicOptions: ["allowedFlags", "requireFlag"],
  },
];
```

| Option         | Default                          | Behavior                                                |
| -------------- | -------------------------------- | ------------------------------------------------------- |
| `allowedFlags` | none, required and public        | Comma-separated flag families: `country`, `pol`, `pony` |
| `requireFlag`  | none, required and public        | `"true"` rejects posts and replies that request no flag |
| `serviceUrl`   | `https://flags.5chan.app/api/v1` | Flag issuer service endpoint, `http:` or `https:`       |
| `issuer`       | `flags.5chan.app`                | Expected issuer name in signed assertions               |
| `namespace`    | `5chan`                          | Top-level comment object key for immutable data         |
| `profile`      | `5chan`                          | Flag profile to validate; this release supports 5chan   |
| `emitFlair`    | `true`                           | Mirrors the verified flag to author community flairs    |
| `error`        | `Flag verification failed.`      | Error prefix shown if verification fails                |

### Why two options must be public

A client has to know, before the author publishes, which flag families a board accepts and whether a flag is mandatory. Otherwise it cannot show the right flag selector, and the author is rejected by a rule they could not see.

`options` are private to the community owner. The only part a client can read is `community.challenges[i].publicOptions`, and pkc-js copies an option there only when the owner both sets it in `options` and names it in `publicOptions`. An option left at its default is not published, even when named. So the challenge refuses settings where either option is unset or unlisted, rather than let a client guess a default the owner may have changed.

`requireFlag` must be exactly `"true"` or `"false"`, because clients read the raw string. Clients should split `allowedFlags` on commas, trim each part and lowercase it.

The other options stay private unless the owner chooses to publish them. A client never needs `serviceUrl`: the issuer URL reaches it inside the challenge itself.

pkc-js runs these checks when the community is created, edited or started, and reports a failure as `ERR_CHALLENGE_REQUIRED_OPTION_MISSING` or `ERR_CHALLENGE_SETTINGS_VALIDATION_FAILED`.

### Upgrading from 0.1.x

Settings that worked on 0.1.x fail validation on 0.2.0 until both options are set and published. Before upgrading, edit each community that uses this challenge:

```diff
 {
   name: "@bitsocial/flags-challenge",
   options: {
     allowedFlags: "country,pol",
+    requireFlag: "false",
   },
+  publicOptions: ["allowedFlags", "requireFlag"],
 }
```

A community that relied on the defaults sets `allowedFlags: "country,pol,pony"` and `requireFlag: "false"` to keep its behavior.

### Examples

Boards where every post must carry a flag, such as `/pol/`, set `requireFlag` to `"true"`. With `"false"`, a client that omits the flag request is accepted. A comment edit that sets `flairs` replaces the comment's flairs, so those flairs must include a flag too; other edits and non-comment publications are not affected. A country flag sent only as a challenge answer counts only on new comments, because pkc-js keeps the challenge's verified flag only for them.

```js
[
  {
    name: "@bitsocial/flags-challenge",
    options: {
      allowedFlags: "country,pol",
      requireFlag: "true",
    },
    publicOptions: ["allowedFlags", "requireFlag"],
  },
];
```

For `/mlp/`, use:

```js
[
  {
    name: "@bitsocial/flags-challenge",
    options: {
      allowedFlags: "pony",
      requireFlag: "false",
    },
    publicOptions: ["allowedFlags", "requireFlag"],
  },
];
```

## 5chan Flag Requests

Clients request a flag by publishing a challenge-readable flag value on the comment, usually through `flair`:

```js
{
  flair: { type: "country", code: "auto", text: "flag:country:auto" }
}
```

Supported 5chan request strings:

- `flag:country:auto`
- `flag:pol:AC`
- `flag:pony:AJ`

A client can also pre-answer this challenge with a request string prefixed by `bitsocial-flags:5chan:`. On pkc-js 0.0.152 and later, `challengeAnswers` is a record keyed by the challenge's index in `community.challenges`; on 0.0.151 and older it is a positional array, and the challenge finds the answer in any slot:

```js
// pkc-js 0.0.152+, with this challenge at index 1
challengeRequest: {
  challengeAnswers: { 1: "bitsocial-flags:5chan:flag:country:auto" },
}
// pkc-js 0.0.151 and older
challengeRequest: {
  challengeAnswers: ["bitsocial-flags:5chan:flag:country:auto"],
}
```

The challenge works on both node versions. It reads the flag from, in order: its own pre-answer (`challengeAnswer`, passed by pkc-js 0.0.152+), any other prefixed pre-answer in `challengeAnswers` (array or record), then the comment's `flag`, `flair` and `flairs`. Pre-answers without the prefix are ignored.

Flairs that are not flag requests, such as a topic flair `{ text: "flash:game" }`, are ignored. A flair counts as a flag request when its text uses the syntax above (`flag:...` or a flag family prefix such as `pol:`) or its `type` or `kind` names a flag family (`country`, `pol`, `pony` or an alias such as `memeflag` or `mlp`). A comment carries one flag: every flag request on it is checked, and a comment that requests two different flags is rejected.

Country flags use `auto` because the issuer service must derive the country from the challenge iframe request IP. The challenge does not trust a client-provided country code as proof of location. `/pol/` memeflags and `/mlp/` pony flags are free user choices, so they do not require the iframe flow.

## Verified Comment Shape

For a country flag, the challenge returns a result like:

```js
{
  success: true,
  comment: {
    "5chan": {
      country: "US",
      flag: {
        type: "country",
        code: "US",
        text: "flag:country:us",
        label: "US"
      },
      issuer: "flags.5chan.app",
      issuedAt: 1770000000,
      signature: {
        publicKey: "flag-service-public-key",
        signature: "flag-service-signature",
        type: "ed25519"
      }
    }
  },
  commentUpdate: {
    author: {
      community: {
        flairs: [{ text: "flag:country:us", type: "country", code: "US" }]
      }
    }
  }
}
```

For `/pol/` memeflags and `/mlp/` pony flags, clients render the selected flag from the comment flair fields they publish. The challenge does not add a signed `comment["5chan"]` assertion for those board-choice flags.

## Issuer Service Contract

The challenge creates a lazy iframe URL:

```text
https://flags.5chan.app/api/v1/iframe/<sessionId>/lazy#payload=<base64url-cbor>
```

The payload includes:

- the original challenge request;
- `requestedFlag`;
- `profile`, `namespace`, and `issuer`;
- a community-signed CBOR payload signature.

When the user completes the iframe flow, the challenge calls:

```text
POST https://flags.5chan.app/api/v1/challenge/verify
Content-Type: application/cbor
Accept: application/json
```

The issuer should return:

```js
{
  success: true,
  flag: {
    type: "country",
    code: "US",
    issuer: "flags.5chan.app",
    issuedAt: 1770000000,
    signature: {
      publicKey: "flag-service-public-key",
      signature: "flag-service-signature",
      type: "ed25519"
    }
  }
}
```

For country flags, the service can also return `{ success: true, country: "US", issuer, issuedAt, signature }`.

Issuer service deployment is intentionally outside this package. The challenge only defines the community-node integration and the issuer API contract.

## Development

```bash
corepack yarn install
corepack yarn type-check
corepack yarn test
corepack yarn test:coverage
corepack yarn build
```

## Publishing

Create the GitHub release and changelog with release-it:

```bash
corepack yarn release 0.1.0
```

The command expects the current branch to have an upstream and needs a GitHub token that can create releases. It writes `CHANGELOG.md`, creates a `v0.1.0` tag, and opens the GitHub release.

The first npm publish must create the package before trusted publishing can be configured:

```bash
npm publish --access public
```

After the package exists, configure npm trusted publishing:

- Publisher: GitHub Actions
- Organization: `bitsocialnet`
- Repository: `flags-challenge`
- Workflow filename: `publish.yml`
- Environment: leave blank

Equivalent npm CLI command:

```bash
npm trust github @bitsocial/flags-challenge --repo bitsocialnet/flags-challenge --file publish.yml
```

Future releases publish automatically when `package.json` version changes on `master`. The publish workflow skips versions that already exist on npm. The release commit must not carry `[skip ci]`: GitHub skips push-triggered workflows for it, so the publish workflow would not run.
