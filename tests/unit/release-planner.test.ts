/**
 * Release pass: without ANTHROPIC_API_KEY the template planner names the film and writes a
 * readable logline. Regression: every offline film was titled "Untitled production" and got
 * loglines like "Mira is pulled into night bus driver keeps picking and must decide…".
 */
import { describe, expect, it } from "vitest";
import { mockBible, storyLogline, storyTitle } from "@/server/director/mock-planner";
import { slugForRename } from "@/server/director/slug";

describe("offline planner titles and loglines", () => {
  it.each([
    ["A night bus driver keeps picking up the same passenger", "The Same Passenger"],
    ["A lighthouse keeper finds a door in the sea", "A Door in the Sea"],
    ["Make a short film about a robot learning to paint", "A Robot Learning to Paint"],
    ["Two sisters inherit a haunted vineyard in Tuscany", "A Haunted Vineyard in Tuscany"],
    ["Cyberpunk detective in neon Tokyo", "Cyberpunk Detective in Neon Tokyo"],
  ])("%s -> %s", (prompt, title) => {
    expect(storyTitle(prompt)).toBe(title);
  });

  it("falls back to the key words for long prompts with no clear noun phrase", () => {
    const t = storyTitle("Neon rain falls while cyberpunk detectives chase rogue androids through markets");
    expect(t.length).toBeGreaterThan(0);
    expect(t.split(" ").length).toBeLessThanOrEqual(5);
  });

  it("uses the prompt as a plain one-sentence logline", () => {
    expect(storyLogline("make a film about a robot learning to paint")).toBe("A robot learning to paint.");
    expect(storyLogline("A night bus driver keeps picking up the same passenger. It rains all night.")).toBe(
      "A night bus driver keeps picking up the same passenger.",
    );
    expect(storyLogline("")).toBe("An original story.");
  });

  it("names the bible from the prompt unless the user gave a title", () => {
    const base = { prompt: "A lighthouse keeper finds a door in the sea", format: "short_film" as const, mode: "one_shot" as const, language: "en-US", linked: [] };
    const named = mockBible(base);
    expect(named.title).toBe("A Door in the Sea");
    expect(named.logline).toBe("A lighthouse keeper finds a door in the sea.");
    expect(named.locations[0]!.name).toBe("Main location");
    expect(mockBible({ ...base, title: "Tidewater" }).title).toBe("Tidewater");
  });

  it("gives an untitled public film a share link with its real name, once", () => {
    expect(slugForRename("untitled-production-4e4b3f0c", "The Same Passenger")).toMatch(/^the-same-passenger-[0-9a-f]{8}$/);
    // Slugs made from a real title never change, so shared links keep working.
    expect(slugForRename("the-same-passenger-1a2b3c4d", "A New Name")).toBeNull();
    expect(slugForRename(null, "A New Name")).toBeNull();
    expect(slugForRename("untitled-production-4e4b3f0c", "Untitled production")).toBeNull();
  });
});
