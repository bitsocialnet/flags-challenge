import type {
  CommunityChallengeSetting,
  GetChallengeArgs,
} from "@pkcprotocol/pkc-js/dist/node/community/types.js";
import type { DecryptedChallengeRequestMessageTypeWithCommunityAuthor } from "@pkcprotocol/pkc-js/dist/node/pubsub-messages/types.js";
import type { LocalCommunity } from "@pkcprotocol/pkc-js/dist/node/runtime/node/community/local-community.js";
import * as cborg from "cborg";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import ChallengeFileFactory, {
  getRequestedFlag,
  getRequestedFlagResult,
  parseFiveChanFlagSelection,
} from "../src/index.js";
import { createCountryAutoFlag, normalizeVerifiedFlag } from "../src/flags.js";
import { getPublicKeyFromPrivateKey } from "../src/pkc-js-signer.js";
import { optionInputs, parseOptions } from "../src/schema.js";

type MockResponseOptions = {
  ok?: boolean;
  status?: number;
  jsonThrows?: boolean;
};

const createResponse = (body: unknown, options: MockResponseOptions = {}) => {
  const { ok = true, status = 200, jsonThrows = false } = options;
  return {
    ok,
    status,
    json: jsonThrows
      ? vi.fn().mockRejectedValue(new Error("bad json"))
      : vi.fn().mockResolvedValue(body),
  };
};

const stubFetch = (...responses: Array<ReturnType<typeof createResponse>>) => {
  const fetchMock = vi.fn();
  for (const response of responses) {
    fetchMock.mockResolvedValueOnce(response);
  }
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const decodeBase64Url = (value: string) => {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  return Buffer.from(base64, "base64");
};

const getLazyChallengeParts = (challengeUrl: string) => {
  const url = new URL(challengeUrl);
  const pathMatch = url.pathname.match(/\/iframe\/([^/]+)\/lazy$/);
  const payload = new URLSearchParams(url.hash.slice(1)).get("payload");
  if (!pathMatch?.[1] || !payload) {
    throw new Error(`Invalid lazy challenge URL: ${challengeUrl}`);
  }

  return {
    sessionId: decodeURIComponent(pathMatch[1]),
    payload: cborg.decode(decodeBase64Url(payload)) as Record<string, unknown>,
  };
};

const settings = (
  options: Record<string, unknown> = {},
  publicOptions?: string[],
) =>
  ({
    options,
    ...(publicOptions ? { publicOptions } : {}),
  }) as CommunityChallengeSetting;

type Logger = GetChallengeArgs["log"];

const createLog = () =>
  Object.assign(vi.fn(), {
    error: vi.fn(),
    trace: vi.fn(),
  }) as unknown as Logger & {
    mock: { calls: unknown[][] };
    error: { mock: { calls: unknown[][] } };
    trace: { mock: { calls: unknown[][] } };
  };

const validSettings = (
  options: Record<string, unknown> = {},
  publicOptions: string[] = ["allowedFlags", "requireFlag"],
) =>
  settings(
    { allowedFlags: "country,pol", requireFlag: "false", ...options },
    publicOptions,
  );

const validate = (challengeSettings: CommunityChallengeSetting) =>
  ChallengeFileFactory({
    challengeSettings,
    log: createLog(),
  }).validateChallengeSettings?.({
    community: {} as never,
    challengeIndex: 0,
    log: createLog(),
  });

const createCommentRequest = (flair?: unknown) =>
  ({
    comment: {
      content: "flag test",
      ...(flair !== undefined ? { flair } : {}),
      signature: {
        publicKey: "author-public-key-1",
        signature: "comment-signature-1",
      },
    },
  }) as DecryptedChallengeRequestMessageTypeWithCommunityAuthor;

const createReplyRequest = (flairs?: unknown[]) =>
  ({
    comment: {
      content: "flag reply",
      parentCid: "parent-cid",
      postCid: "post-cid",
      ...(flairs ? { flairs } : {}),
      signature: {
        publicKey: "author-public-key-1",
        signature: "comment-signature-1",
      },
    },
  }) as DecryptedChallengeRequestMessageTypeWithCommunityAuthor;

const createChallengeAnswerRequest = (answer: string) =>
  ({
    challengeAnswers: [answer],
    comment: {
      content: "flag answer request",
      signature: {
        publicKey: "author-public-key-1",
        signature: "comment-signature-1",
      },
    },
  }) as DecryptedChallengeRequestMessageTypeWithCommunityAuthor;

const testPrivateKey = Buffer.alloc(32, 7).toString("base64");
let community: LocalCommunity;

beforeAll(async () => {
  const publicKey = await getPublicKeyFromPrivateKey(testPrivateKey);
  community = {
    address: "politically-incorrect.bso",
    title: "/pol/ - Politically Incorrect",
    signer: {
      privateKey: testPrivateKey,
      publicKey,
      type: "ed25519",
    },
  } as LocalCommunity;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const runChallenge = (
  request: DecryptedChallengeRequestMessageTypeWithCommunityAuthor,
  optionOverrides: Record<string, unknown> = {},
  runtimeCommunity: unknown = community,
  challengeAnswer?: string,
  log: Logger = createLog(),
) => {
  const challengeSettings = settings(optionOverrides);
  const challengeFile = ChallengeFileFactory({
    challengeSettings,
    log: createLog(),
  });
  return challengeFile.getChallenge({
    challengeRequestMessage: request,
    challengeIndex: 0,
    community: runtimeCommunity as LocalCommunity,
    log,
    ...(challengeAnswer !== undefined ? { challengeAnswer } : {}),
  });
};

describe("5chan flag selection parsing", () => {
  it("parses country, political, and pony request formats", () => {
    expect(
      parseFiveChanFlagSelection({
        type: "country",
        code: "auto",
        text: "flag:country:auto",
      }),
    ).toMatchObject({ type: "country", code: "AUTO" });
    expect(parseFiveChanFlagSelection("pol:AC")).toMatchObject({
      type: "pol",
      code: "AC",
      label: "Anarcho-Capitalist",
    });
    expect(parseFiveChanFlagSelection("flag:pony:AJ")).toMatchObject({
      type: "pony",
      code: "AJ",
      label: "Applejack",
    });
    expect(
      parseFiveChanFlagSelection("bitsocial-flags:5chan:flag:country:auto"),
    ).toMatchObject({ type: "country", code: "AUTO" });
  });

  it("extracts explicit flag requests from comment flair fields", () => {
    expect(getRequestedFlag(createCommentRequest("flag:pol:AN"))).toMatchObject(
      {
        type: "pol",
        code: "AN",
      },
    );
    expect(
      getRequestedFlag(createReplyRequest([{ text: "flag:pony:AJ" }])),
    ).toMatchObject({
      type: "pony",
      code: "AJ",
    });
    expect(
      getRequestedFlag(
        createChallengeAnswerRequest("bitsocial-flags:5chan:flag:country:auto"),
      ),
    ).toMatchObject({ type: "country", code: "AUTO" });
  });

  it("reports where requested flags were found", () => {
    expect(
      getRequestedFlagResult(createCommentRequest("flag:pol:AN")),
    ).toMatchObject({
      status: "flag",
      source: "comment.flair",
    });
    expect(
      getRequestedFlagResult(createReplyRequest([{ text: "flag:pony:AJ" }])),
    ).toMatchObject({
      status: "flag",
      source: "comment.flairs",
    });
    expect(
      getRequestedFlagResult(
        createChallengeAnswerRequest("bitsocial-flags:5chan:flag:country:auto"),
      ),
    ).toMatchObject({
      status: "flag",
      source: "challengeAnswers",
    });
  });

  it("skips unrelated challenge answers before parsing explicit flag answers", () => {
    expect(
      getRequestedFlagResult({
        challengeAnswers: [
          "captcha-answer",
          "bitsocial-flags:5chan:flag:country:auto",
        ],
        comment: {
          content: "mixed challenge answers",
        },
      } as DecryptedChallengeRequestMessageTypeWithCommunityAuthor),
    ).toMatchObject({
      status: "flag",
      source: "challengeAnswers",
      flag: {
        type: "country",
        code: "AUTO",
      },
    });
  });

  it.each([
    [
      "array",
      ["captcha-answer", "", "bitsocial-flags:5chan:flag:country:auto"],
    ],
    [
      "record",
      { "0": "captcha-answer", "2": "bitsocial-flags:5chan:flag:country:auto" },
    ],
  ])(
    "reads flag challenge answers from the %s shape before comment flairs",
    (_shape, challengeAnswers) => {
      expect(
        getRequestedFlagResult({
          challengeAnswers,
          comment: {
            content: "flag answer and flair",
            flairs: [{ text: "flag:country:auto" }],
          },
        } as unknown as DecryptedChallengeRequestMessageTypeWithCommunityAuthor),
      ).toMatchObject({
        status: "flag",
        source: "challengeAnswers",
        flag: { type: "country", code: "AUTO" },
      });
    },
  );

  it("prefers this challenge's own prefixed challengeAnswer over other pre-answers", () => {
    const request = {
      challengeAnswers: {
        "0": "bitsocial-flags:5chan:flag:pol:AC",
        "3": "bitsocial-flags:5chan:flag:country:auto",
      },
      comment: { content: "own answer" },
    } as unknown as DecryptedChallengeRequestMessageTypeWithCommunityAuthor;

    expect(
      getRequestedFlagResult(
        request,
        "bitsocial-flags:5chan:flag:country:auto",
      ),
    ).toMatchObject({
      status: "flag",
      source: "challengeAnswers",
      flag: { type: "country", code: "AUTO" },
    });
    expect(
      getRequestedFlag(request, "bitsocial-flags:5chan:flag:country:auto"),
    ).toMatchObject({ type: "country", code: "AUTO" });
  });

  it("ignores a challengeAnswer without the flag prefix", () => {
    expect(
      getRequestedFlagResult(
        {
          challengeAnswers: { "1": "flag:country:auto" },
          comment: { content: "unprefixed answer", flair: "flag:pol:AN" },
        } as unknown as DecryptedChallengeRequestMessageTypeWithCommunityAuthor,
        "flag:country:auto",
      ),
    ).toMatchObject({
      status: "flag",
      source: "comment.flair",
      flag: { type: "pol", code: "AN" },
    });
  });

  it.each([
    ["comment.flag", { flag: "flag:pol:AC" }],
    ["comment.flair", { flair: "flag:pol:AC" }],
    ["comment.flairs", { flairs: [{ text: "flag:pol:AC" }] }],
  ])(
    "falls back to %s when no challenge answer carries a flag",
    (source, flagFields) => {
      expect(
        getRequestedFlagResult(
          {
            challengeAnswers: { "0": "captcha-answer" },
            comment: { content: "fallback", ...flagFields },
          } as unknown as DecryptedChallengeRequestMessageTypeWithCommunityAuthor,
          "captcha-answer",
        ),
      ).toMatchObject({
        status: "flag",
        source,
        flag: { type: "pol", code: "AC" },
      });
    },
  );

  it("ignores board-choice flags sent only as challenge answers", () => {
    expect(
      getRequestedFlagResult(
        createChallengeAnswerRequest("bitsocial-flags:5chan:flag:pol:AC"),
      ),
    ).toEqual({ status: "none" });
    expect(
      getRequestedFlagResult({
        challengeAnswers: ["bitsocial-flags:5chan:flag:pol:AC"],
        comment: {
          content: "flag answer and flair",
          flairs: [{ text: "flag:pony:AJ" }],
        },
      } as DecryptedChallengeRequestMessageTypeWithCommunityAuthor),
    ).toMatchObject({
      status: "flag",
      source: "comment.flairs",
      flag: { type: "pony", code: "AJ" },
    });
  });

  it("ignores challenge-answer flags on publications other than new comments", () => {
    expect(
      getRequestedFlagResult({
        challengeAnswers: ["bitsocial-flags:5chan:flag:country:auto"],
        commentEdit: { commentCid: "comment-cid", flairs: [] },
      } as unknown as DecryptedChallengeRequestMessageTypeWithCommunityAuthor),
    ).toEqual({ status: "none" });
    expect(
      getRequestedFlagResult({
        challengeAnswers: ["bitsocial-flags:5chan:flag:country:auto"],
        commentEdit: {
          commentCid: "comment-cid",
          flairs: [{ text: "flag:country:auto" }],
        },
      } as unknown as DecryptedChallengeRequestMessageTypeWithCommunityAuthor),
    ).toMatchObject({
      status: "flag",
      source: "comment.flairs",
      flag: { type: "country", code: "AUTO" },
    });
    expect(
      getRequestedFlagResult({
        challengeAnswers: ["bitsocial-flags:5chan:flag:country:zz9"],
        commentEdit: { commentCid: "comment-cid" },
      } as unknown as DecryptedChallengeRequestMessageTypeWithCommunityAuthor),
    ).toMatchObject({ status: "invalid", source: "challengeAnswers" });
  });

  it("reports invalid explicit flag requests in comment flairs", () => {
    expect(
      getRequestedFlagResult(createReplyRequest([{ text: "flag:pony:NOPE" }])),
    ).toMatchObject({
      status: "invalid",
      source: "comment.flairs",
      value: { text: "flag:pony:NOPE" },
    });
  });

  it("ignores flairs that are not flag requests", () => {
    expect(
      getRequestedFlagResult(createReplyRequest([{ text: "flash:game" }])),
    ).toEqual({ status: "none" });
    expect(
      getRequestedFlagResult(createCommentRequest({ text: "Meta" })),
    ).toEqual({ status: "none" });
    expect(
      getRequestedFlagResult(
        createReplyRequest([
          { text: "flash:game", type: "topic" },
          { text: "Meta", kind: "tag" },
        ]),
      ),
    ).toEqual({ status: "none" });
    expect(
      getRequestedFlagResult(
        createReplyRequest([{ text: "flash:game" }, { text: "flag:pol:AC" }]),
      ),
    ).toMatchObject({
      status: "flag",
      source: "comment.flairs",
      flag: { type: "pol", code: "AC" },
    });
    expect(
      getRequestedFlagResult(
        createReplyRequest([{ text: "Applejack", kind: "mlp", code: "NOPE" }]),
      ),
    ).toMatchObject({ status: "invalid", source: "comment.flairs" });
  });

  it("checks every flag request on a publication, not just the first", () => {
    expect(
      getRequestedFlagResult(
        createReplyRequest([
          { text: "flag:pol:AC" },
          { text: "flag:pony:NOPE" },
        ]),
      ),
    ).toMatchObject({
      status: "invalid",
      source: "comment.flairs",
      value: { text: "flag:pony:NOPE" },
    });
    expect(
      getRequestedFlagResult(
        createReplyRequest([
          { text: "flag:pol:AC" },
          { text: "flag:country:us" },
        ]),
      ),
    ).toMatchObject({
      status: "invalid",
      source: "comment.flairs",
      value: { text: "flag:country:us" },
    });
    expect(
      getRequestedFlagResult({
        challengeAnswers: ["bitsocial-flags:5chan:flag:country:auto"],
        comment: {
          content: "same flag in answer and flair",
          flairs: [
            { type: "country", code: "auto", text: "flag:country:auto" },
          ],
        },
      } as unknown as DecryptedChallengeRequestMessageTypeWithCommunityAuthor),
    ).toMatchObject({
      status: "flag",
      source: "challengeAnswers",
      flag: { type: "country", code: "AUTO" },
    });
  });

  it("normalizes only issuer flags that match the requested selection", () => {
    const requested = parseFiveChanFlagSelection("flag:pol:AC");
    if (!requested) throw new Error("Expected requested flag");

    expect(normalizeVerifiedFlag(requested, "flag:pol:AN")).toBeUndefined();
    expect(
      normalizeVerifiedFlag(createCountryAutoFlag(), "flag:country:auto"),
    ).toBeUndefined();
  });
});

describe("validateChallengeSettings", () => {
  it("accepts settings that set and publish allowedFlags and requireFlag", () => {
    expect(() => validate(validSettings())).not.toThrow();
    expect(() =>
      validate(
        validSettings(
          { requireFlag: "true", serviceUrl: "http://localhost:3" },
          ["requireFlag", "allowedFlags", "serviceUrl"],
        ),
      ),
    ).not.toThrow();
  });

  it("marks allowedFlags and requireFlag as the only required options", () => {
    expect(
      optionInputs
        .filter((input) => "required" in input && input.required)
        .map((input) => input.option),
    ).toEqual(["allowedFlags", "requireFlag"]);
  });

  it.each([
    ["neither is published", undefined, /allowedFlags and requireFlag/],
    ["publicOptions is empty", [], /allowedFlags and requireFlag/],
    ["allowedFlags is not published", ["requireFlag"], /include allowedFlags,/],
    ["requireFlag is not published", ["allowedFlags"], /include requireFlag,/],
  ])("rejects settings where %s", (_name, publicOptions, message) => {
    expect(() =>
      validate(
        settings(
          { allowedFlags: "country", requireFlag: "true" },
          publicOptions,
        ),
      ),
    ).toThrow(message);
  });

  it.each([
    ["unset", {}],
    ["empty", { allowedFlags: "" }],
    ["blank", { allowedFlags: "  " }],
  ])("rejects an %s allowedFlags", (_name, options) => {
    expect(() =>
      validate(
        settings({ requireFlag: "false", ...options }, [
          "allowedFlags",
          "requireFlag",
        ]),
      ),
    ).toThrow(/allowedFlags must be set/);
  });

  it.each([
    ["only separators", " , ,, "],
    ["an unknown family", "country,memes"],
  ])("rejects allowedFlags with %s", (_name, allowedFlags) => {
    expect(() => validate(validSettings({ allowedFlags }))).toThrow(
      /Invalid challenge options/,
    );
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["a loose boolean", "yes"],
    ["not a boolean", "maybe"],
  ])("rejects a requireFlag that is %s", (_name, requireFlag) => {
    const { requireFlag: _omitted, ...withoutRequireFlag } =
      validSettings().options ?? {};
    expect(() =>
      validate(
        settings(
          requireFlag === undefined
            ? withoutRequireFlag
            : { ...withoutRequireFlag, requireFlag },
          ["allowedFlags", "requireFlag"],
        ),
      ),
    ).toThrow(
      /requireFlag must be set to "true" or "false"|Invalid challenge options/,
    );
  });

  it.each([
    ["not a URL", "flags.5chan.app"],
    ["not http or https", "ftp://flags.5chan.app/api/v1"],
  ])("rejects a serviceUrl that is %s", (_name, serviceUrl) => {
    expect(() => validate(validSettings({ serviceUrl }))).toThrow(
      /serviceUrl must be an http: or https: URL/,
    );
  });

  it.each([
    ["emitFlair", "sometimes"],
    ["namespace", "5 chan"],
    ["profile", "4chan"],
  ])("rejects an invalid %s", (option, value) => {
    expect(() => validate(validSettings({ [option]: value }))).toThrow(
      /Invalid challenge options/,
    );
  });

  it("does not contact the issuer service", () => {
    const fetchMock = stubFetch();
    validate(validSettings());
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("logging", () => {
  it("writes getChallenge lines to the log pkc-js passes", async () => {
    const log = createLog();
    await runChallenge(
      createCommentRequest(),
      { requireFlag: true },
      community,
      undefined,
      log,
    );

    expect(log.mock.calls[0]?.[0]).toMatch(/^getChallenge community=/);
    expect(log.error.mock.calls[0]?.[0]).toMatch(/No requested flag found/);
  });

  it("writes issuer request traces to the log pkc-js passes", async () => {
    stubFetch(createResponse({ success: false, error: "nope" }));
    const log = createLog();
    const result = await runChallenge(
      createCommentRequest("flag:country:auto"),
      {},
      community,
      undefined,
      log,
    );
    if (!("verify" in result)) throw new Error("expected an iframe challenge");
    await result.verify("");

    expect(log.trace.mock.calls.map((call) => call[0])).toEqual([
      "POST %s request body (CBOR, %d bytes)",
      "POST %s response status=%d body=%o",
    ]);
  });
});

describe("Bitsocial flags challenge package", () => {
  it("exposes URL challenge metadata and option inputs", () => {
    const challengeFile = ChallengeFileFactory({
      challengeSettings: {} as CommunityChallengeSetting,
      log: createLog(),
    });
    const options = challengeFile.optionInputs?.map((input) => input.option);

    expect(challengeFile.type).toBe("url/iframe");
    expect(challengeFile.description).toMatch(/flag/i);
    expect(options).toContain("serviceUrl");
    expect(options).toContain("issuer");
    expect(options).toContain("namespace");
    expect(options).toContain("allowedFlags");
    expect(options).toContain("requireFlag");
  });

  it("accepts publications without a flag request", async () => {
    const result = await runChallenge(createCommentRequest());

    expect(result).toEqual({ success: true });
  });

  it("rejects posts and replies without a flag request when requireFlag is enabled", async () => {
    for (const request of [createCommentRequest(), createReplyRequest()]) {
      await expect(
        runChallenge(request, { requireFlag: "true" }),
      ).resolves.toEqual({
        success: false,
        error: "Flag verification failed. A flag is required on this board.",
      });
    }
  });

  it("rejects a 'none' flag selection when requireFlag is enabled", async () => {
    const result = await runChallenge(createCommentRequest("none"), {
      requireFlag: "true",
    });

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining("A flag is required"),
    });
  });

  it("still accepts flagged comments and non-comment publications when requireFlag is enabled", async () => {
    await expect(
      runChallenge(createCommentRequest("flag:pol:AN"), { requireFlag: true }),
    ).resolves.toEqual({ success: true });

    await expect(
      runChallenge(
        {
          commentEdit: {
            commentCid: "comment-cid",
            content: "edited",
            signature: {
              publicKey: "author-public-key-1",
              signature: "comment-edit-signature-1",
            },
          },
        } as DecryptedChallengeRequestMessageTypeWithCommunityAuthor,
        { requireFlag: true },
      ),
    ).resolves.toEqual({ success: true });

    await expect(
      runChallenge(
        {
          vote: {
            commentCid: "comment-cid",
            vote: 1,
          },
        } as unknown as DecryptedChallengeRequestMessageTypeWithCommunityAuthor,
        { requireFlag: true },
      ),
    ).resolves.toEqual({ success: true });
  });

  it("rejects board-choice flags sent only as challenge answers when requireFlag is enabled", async () => {
    for (const answer of [
      "bitsocial-flags:5chan:flag:pol:AC",
      "bitsocial-flags:5chan:flag:pony:AJ",
    ]) {
      await expect(
        runChallenge(createChallengeAnswerRequest(answer), {
          requireFlag: true,
        }),
      ).resolves.toEqual({
        success: false,
        error: "Flag verification failed. A flag is required on this board.",
      });
    }

    await expect(
      runChallenge(
        {
          challengeAnswers: ["bitsocial-flags:5chan:flag:pol:AC"],
          comment: {
            content: "flag answer and flair",
            flairs: [{ text: "flag:pol:AC" }],
          },
        } as DecryptedChallengeRequestMessageTypeWithCommunityAuthor,
        { requireFlag: true },
      ),
    ).resolves.toEqual({ success: true });
  });

  it("requires a flag on comment edits that replace flairs when requireFlag is enabled", async () => {
    const createFlairsEditRequest = (flairs: unknown[]) =>
      ({
        commentEdit: {
          commentCid: "comment-cid",
          flairs,
          signature: {
            publicKey: "author-public-key-1",
            signature: "comment-edit-signature-1",
          },
        },
      }) as DecryptedChallengeRequestMessageTypeWithCommunityAuthor;

    await expect(
      runChallenge(createFlairsEditRequest([]), { requireFlag: true }),
    ).resolves.toEqual({
      success: false,
      error: "Flag verification failed. A flag is required on this board.",
    });
    // pkc-js keeps the challenge's verified flag only for new comments, so a
    // country flag sent only as a challenge answer would not reach the edit.
    await expect(
      runChallenge(
        {
          ...createFlairsEditRequest([]),
          challengeAnswers: ["bitsocial-flags:5chan:flag:country:auto"],
        },
        { requireFlag: true },
      ),
    ).resolves.toEqual({
      success: false,
      error: "Flag verification failed. A flag is required on this board.",
    });
    await expect(
      runChallenge(createFlairsEditRequest([{ text: "flag:pol:AN" }]), {
        requireFlag: true,
      }),
    ).resolves.toEqual({ success: true });
    await expect(runChallenge(createFlairsEditRequest([]))).resolves.toEqual({
      success: true,
    });
  });

  it("treats flairs that are not flag requests as no flag", async () => {
    await expect(
      runChallenge(createReplyRequest([{ text: "flash:game" }])),
    ).resolves.toEqual({ success: true });
    await expect(
      runChallenge(createReplyRequest([{ text: "flash:game", type: "topic" }])),
    ).resolves.toEqual({ success: true });
    await expect(
      runChallenge(
        createReplyRequest([{ text: "flash:game" }, { text: "flag:pol:AC" }]),
      ),
    ).resolves.toEqual({ success: true });
    await expect(
      runChallenge(createReplyRequest([{ text: "flash:game" }]), {
        requireFlag: true,
      }),
    ).resolves.toEqual({
      success: false,
      error: "Flag verification failed. A flag is required on this board.",
    });
  });

  it("rejects publications that request a second, different flag", async () => {
    await expect(
      runChallenge(
        createReplyRequest([{ text: "flag:pol:AC" }, { text: "flag:pony:AJ" }]),
        { allowedFlags: "pol" },
      ),
    ).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("Requested flag is not supported"),
    });
    await expect(
      runChallenge(
        createReplyRequest([
          { text: "flag:pol:AC" },
          { text: "flag:country:us" },
        ]),
      ),
    ).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("Requested flag is not supported"),
    });
  });

  it("rejects malformed explicit flag requests", async () => {
    const result = await runChallenge(
      createCommentRequest({ type: "pol", code: "ZZ" }),
    );

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining("Requested flag is not supported"),
    });
  });

  it("rejects flag families outside board configuration", async () => {
    const result = await runChallenge(createCommentRequest("flag:pony:AJ"), {
      allowedFlags: "country,pol",
    });

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining("pony is not allowed"),
    });
  });

  it("creates an issuer-backed iframe challenge for requested country flags", async () => {
    const result = await runChallenge(
      createCommentRequest({
        type: "country",
        code: "auto",
        text: "flag:country:auto",
      }),
    );

    if (!("challenge" in result)) throw new Error("Expected challenge result");

    const { payload } = getLazyChallengeParts(result.challenge);
    expect(result.type).toBe("url/iframe");
    expect(payload).toMatchObject({
      issuer: "flags.5chan.app",
      namespace: "5chan",
      profile: "5chan",
      requestedFlag: {
        type: "country",
        code: "AUTO",
        text: "flag:country:auto",
      },
      signature: {
        publicKey: expect.any(Uint8Array),
        signature: expect.any(Uint8Array),
      },
    });
  });

  it("creates the country iframe from a record-shaped pre-answer on a requireFlag board", async () => {
    const answer = "bitsocial-flags:5chan:flag:country:auto";
    const request = {
      challengeAnswers: { "1": answer },
      comment: {
        content: "pkc-js 0.0.152 pre-answer",
        signature: {
          publicKey: "author-public-key-1",
          signature: "comment-signature-1",
        },
      },
    } as unknown as DecryptedChallengeRequestMessageTypeWithCommunityAuthor;

    for (const challengeAnswer of [answer, undefined]) {
      const result = await runChallenge(
        request,
        { requireFlag: "true" },
        community,
        challengeAnswer,
      );

      if (!("challenge" in result))
        throw new Error("Expected challenge result");
      expect(getLazyChallengeParts(result.challenge).payload).toMatchObject({
        requestedFlag: { type: "country", code: "AUTO" },
      });
    }
  });

  it("uses the challengeAnswer passed to getChallenge over a flag pre-answer under another key", async () => {
    const ownAnswer = "bitsocial-flags:5chan:flag:country:auto";
    const result = await runChallenge(
      {
        challengeAnswers: {
          "0": "bitsocial-flags:5chan:flag:pol:AC",
          "1": ownAnswer,
        },
        comment: { content: "two flag pre-answers" },
      } as unknown as DecryptedChallengeRequestMessageTypeWithCommunityAuthor,
      {},
      community,
      ownAnswer,
    );

    if (!("challenge" in result)) throw new Error("Expected challenge result");
    expect(getLazyChallengeParts(result.challenge).payload).toMatchObject({
      requestedFlag: { type: "country", code: "AUTO" },
    });
  });

  it("emits immutable 5chan country data and mirrored author flairs after verification", async () => {
    const result = await runChallenge(
      createCommentRequest({
        type: "country",
        code: "auto",
        text: "flag:country:auto",
      }),
    );

    if (!("verify" in result)) throw new Error("Expected verify callback");

    const fetchMock = stubFetch(
      createResponse({
        success: true,
        country: "us",
        issuer: "flags.5chan.app",
        issuedAt: 1770000000,
        signature: {
          publicKey: "flag-service-public-key",
          signature: "flag-service-signature",
          type: "ed25519",
        },
      }),
    );

    const verified = await result.verify("");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://flags.5chan.app/api/v1/challenge/verify",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "content-type": "application/cbor",
        }),
      }),
    );
    expect(verified).toEqual({
      success: true,
      comment: {
        "5chan": {
          country: "US",
          flag: {
            type: "country",
            code: "US",
            text: "flag:country:us",
            label: "US",
          },
          issuer: "flags.5chan.app",
          issuedAt: 1770000000,
          signature: {
            publicKey: "flag-service-public-key",
            signature: "flag-service-signature",
            type: "ed25519",
          },
        },
      },
      commentUpdate: {
        author: {
          community: {
            flairs: [
              {
                text: "flag:country:us",
                type: "country",
                code: "US",
              },
            ],
          },
        },
      },
    });
  });

  it("omits mirrored author flairs when emitFlair is disabled", async () => {
    const result = await runChallenge(
      createCommentRequest({
        type: "country",
        code: "auto",
        text: "flag:country:auto",
      }),
      { emitFlair: "off" },
    );

    if (!("verify" in result)) throw new Error("Expected verify callback");

    stubFetch(
      createResponse({
        success: true,
        country: "ca",
        issuer: "flags.5chan.app",
        signature: {
          publicKey: "flag-service-public-key",
          signature: "flag-service-signature",
          type: "ed25519",
        },
      }),
    );

    await expect(result.verify("")).resolves.toEqual({
      success: true,
      comment: {
        "5chan": {
          country: "CA",
          flag: {
            type: "country",
            code: "CA",
            text: "flag:country:ca",
            label: "CA",
          },
          issuer: "flags.5chan.app",
          issuedAt: expect.any(Number),
          signature: {
            publicKey: "flag-service-public-key",
            signature: "flag-service-signature",
            type: "ed25519",
          },
        },
      },
    });
  });

  it("accepts valid memeflags without an issuer iframe", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await runChallenge(createCommentRequest("flag:pol:AC"));

    expect(result).toEqual({ success: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts valid pony flags without an issuer iframe or community signer", async () => {
    const result = await runChallenge(
      createReplyRequest([{ text: "flag:pony:AJ" }]),
      {},
      { address: "pony-posting.bso" },
    );

    expect(result).toEqual({ success: true });
  });

  it("rejects service responses that do not match a requested country flag", async () => {
    const result = await runChallenge(
      createCommentRequest({
        type: "country",
        code: "auto",
        text: "flag:country:auto",
      }),
    );

    if (!("verify" in result)) throw new Error("Expected verify callback");

    stubFetch(
      createResponse({
        success: true,
        flag: {
          type: "pol",
          code: "AC",
          issuer: "flags.5chan.app",
          signature: { signature: "signed-ac" },
        },
      }),
    );

    await expect(result.verify("")).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("invalid flag assertion"),
    });
  });

  it("rejects country verification when the issuer reports failure", async () => {
    const result = await runChallenge(
      createCommentRequest({
        type: "country",
        code: "auto",
        text: "flag:country:auto",
      }),
    );

    if (!("verify" in result)) throw new Error("Expected verify callback");

    stubFetch(
      createResponse({ success: false, error: "Country unavailable." }),
    );

    await expect(result.verify("")).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("Country unavailable."),
    });
  });

  it("rejects country verification when the issuer request fails", async () => {
    const result = await runChallenge(
      createCommentRequest({
        type: "country",
        code: "auto",
        text: "flag:country:auto",
      }),
    );

    if (!("verify" in result)) throw new Error("Expected verify callback");

    stubFetch(
      createResponse(
        { error: "issuer offline" },
        {
          ok: false,
          status: 503,
        },
      ),
    );

    await expect(result.verify("")).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("Bitsocial Flags service error (503)"),
    });
  });

  it("accepts array flag-family options and rejects invalid option values", async () => {
    await expect(
      runChallenge(createCommentRequest("flag:pony:AJ"), {
        allowedFlags: ["country", "pol"],
      }),
    ).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("pony is not allowed"),
    });

    expect(() => parseOptions(settings({ emitFlair: "sometimes" }))).toThrow(
      /Invalid challenge options/,
    );
    expect(parseOptions(settings()).requireFlag).toBe(false);
    expect(parseOptions(settings({ requireFlag: "yes" })).requireFlag).toBe(
      true,
    );
    expect(() => parseOptions(settings({ requireFlag: "maybe" }))).toThrow(
      /Invalid challenge options/,
    );
  });
});
