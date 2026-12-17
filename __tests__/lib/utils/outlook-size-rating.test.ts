import { outlookSizeRating } from "@/lib/utils/outlook-size-rating";

describe("outlookSizeRating", () => {
  it.each([
    // Beacons Dec 13-16 and K-40 Dec 13-16, the ranges both apps show.
    [2, 3, "beginner", "GOOD"],
    [1, 3, "beginner", "GOOD"],
    [2, 3, "advanced", "RIDEABLE"],
    [1, 3, "advanced", "RIDEABLE"],
    [4, 6, "beginner", "MEH"],
    [5, 6, "beginner", "MEH"],
    [3, 6, "beginner", "MEH"],
    [3, 5, "beginner", "MEH"],
    [4, 6, "advanced", "GOOD"],
    [5, 6, "advanced", "GOOD"],
    [3, 6, "advanced", "GOOD"],
    [3, 5, "advanced", "GOOD"],
  ])("rates %d-%d ft for %s as %s", (low, high, level, expected) => {
    expect(outlookSizeRating(low, high, level)).toBe(expected);
  });

  it("rates a top above the surfable max as MEH, even with a mid inside the ideal band", () => {
    expect(outlookSizeRating(1, 5, "beginner")).toBe("MEH");
    expect(outlookSizeRating(3, 13, "advanced")).toBe("MEH");
  });

  it("keeps a top equal to the surfable max", () => {
    expect(outlookSizeRating(3, 4, "beginner")).toBe("RIDEABLE");
    expect(outlookSizeRating(2, 4, "beginner")).toBe("GOOD");
    expect(outlookSizeRating(18, 20, "expert")).toBe("RIDEABLE");
  });

  it("counts both ideal edges as GOOD", () => {
    expect(outlookSizeRating(0, 2, "beginner")).toBe("GOOD"); // mid 1 = ideal min
    expect(outlookSizeRating(2, 4, "beginner")).toBe("GOOD"); // mid 3 = ideal max
    expect(outlookSizeRating(1, 3, "intermediate")).toBe("GOOD"); // mid 2
    expect(outlookSizeRating(4, 6, "intermediate")).toBe("GOOD"); // mid 5
    expect(outlookSizeRating(2, 4, "advanced")).toBe("GOOD"); // mid 3
    expect(outlookSizeRating(7, 9, "advanced")).toBe("GOOD"); // mid 8
    expect(outlookSizeRating(3, 5, "expert")).toBe("GOOD"); // mid 4
    expect(outlookSizeRating(11, 13, "expert")).toBe("GOOD"); // mid 12
  });

  it("rates a mid between the surfable min and the ideal min as RIDEABLE", () => {
    expect(outlookSizeRating(0, 1, "beginner")).toBe("RIDEABLE"); // mid 0.5 = min
    expect(outlookSizeRating(0, 2, "intermediate")).toBe("RIDEABLE"); // mid 1 = min
    expect(outlookSizeRating(1, 3, "expert")).toBe("RIDEABLE"); // mid 2 = min
  });

  it("rates a mid above the ideal max but under the surfable max as RIDEABLE", () => {
    expect(outlookSizeRating(8, 10, "advanced")).toBe("RIDEABLE");
  });

  it("rates a mid under the surfable min as MEH", () => {
    expect(outlookSizeRating(0, 1, "intermediate")).toBe("MEH"); // mid 0.5 < 1
    expect(outlookSizeRating(1, 2, "advanced")).toBe("MEH"); // mid 1.5 < 2
  });

  it.each([null, undefined, "", "  ", "pro", "Beginner-ish"])(
    "gives no rating for level %p",
    (level) => {
      expect(outlookSizeRating(2, 3, level)).toBeNull();
    },
  );

  it("reads a stated level in any case", () => {
    expect(outlookSizeRating(2, 3, " Beginner ")).toBe("GOOD");
  });
});
