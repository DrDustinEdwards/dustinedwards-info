import { describe, expect, it } from "vitest";

import { meta } from "../../app/routes/blog._index";

type Args = Parameters<typeof meta>[0];

const robots = (loaderData: Record<string, unknown>) =>
  (meta({ loaderData } as unknown as Args) as Array<Record<string, unknown>>).find(
    (m) => m.name === "robots",
  )?.content;

describe("the writing index head", () => {
  it("tells crawlers to skip a tag or year that matches no post", () => {
    expect(robots({ activeTag: "bogus", activeYear: null, page: 1, total: 0 })).toMatch(/noindex/);
    expect(robots({ activeTag: null, activeYear: "1999", page: 1, total: 0 })).toMatch(/noindex/);
  });

  it("leaves the index and a filter with posts indexable", () => {
    expect(robots({ activeTag: null, activeYear: null, page: 1, total: 0 })).not.toMatch(/noindex/);
    expect(robots({ activeTag: "real", activeYear: null, page: 1, total: 3 })).not.toMatch(
      /noindex/,
    );
  });
});
