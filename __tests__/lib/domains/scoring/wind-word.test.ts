import { isStrongWind } from "@/lib/domains/scoring/strong-wind";
import { windWord } from "@/lib/domains/scoring/wind-word";

const beach = { wind_offshore_deg: 90, wind_offshore_tol_deg: 30 };
const OFFSHORE = 90;
const SIDE = 135;
const ONSHORE = 270;

describe("windWord", () => {
  it.each([
    [2, null, "clean"],
    [10, OFFSHORE, "clean"],
    [15, OFFSHORE, "clean"],
    [18, OFFSHORE, "strong offshore"],
    [22, OFFSHORE, "blown out"],
    [5, ONSHORE, "clean"],
    [7, SIDE, "manageable"],
    [10, SIDE, "textured"],
    [14, ONSHORE, "textured"],
    [15, SIDE, "blown out"],
    [18, ONSHORE, "blown out"],
    [12, null, null],
    [22, null, "blown out"],
    [null, OFFSHORE, null],
  ])("%s mph from %s reads %s", (speed, direction, word) => {
    expect(windWord(speed, direction, beach)).toBe(word);
  });

  it("gives no word without an orientation, unless every direction is a skip", () => {
    expect(windWord(12, ONSHORE, {})).toBeNull();
    expect(windWord(22, ONSHORE, {})).toBe("blown out");
  });

  it("says blown out exactly when the rating is held to a skip by the wind", () => {
    for (let speed = 0; speed <= 40; speed += 1) {
      for (const direction of [null, ...Array.from({ length: 24 }, (_, i) => i * 15)]) {
        expect(windWord(speed, direction, beach) === "blown out").toBe(isStrongWind(speed, direction, beach));
      }
    }
  });
});
