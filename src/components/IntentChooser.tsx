"use client";

export type Intent = "pick" | "weekends" | "alerts" | "wayhome" | "globe" | "anywhere" | "describe";

const OPTIONS: { id: Intent; icon: string; title: string; text: string }[] = [
  { id: "pick", icon: "📍", title: "I know where I'm going", text: "Pick the place. We'll find the cheapest way to do it: dates, airports and where to stay." },
  { id: "weekends", icon: "🗓️", title: "Weekend planner", text: "Every weekend in the next few weeks, cheapest first. Leave after work on Friday, or make it a long weekend." },
  { id: "alerts", icon: "🔔", title: "Annual leave alerts", text: "Tell us when you're off and where you'd like to go. We check prices every morning and show you the cheapest dates." },
  { id: "wayhome", icon: "🏠", title: "Find my way home", text: "Already away? Flights home from nearby airports, from one more city you fly on to first, or from anywhere in the world." },
  { id: "globe", icon: "🌍", title: "Explore the globe", text: "Spin the world and see the cheapest places to fly from your airport, with dates. Or let us pick one." },
  { id: "anywhere", icon: "🧭", title: "Surprise me", text: "Set a budget and see the best places you can go, or let us pick one for you." },
  { id: "describe", icon: "💬", title: "Describe my trip", text: "Tell us in your own words and we'll set the search up." },
];

/** First question: what does the traveller want to do? */
export function IntentChooser({ onChoose, aiEnabled }: { onChoose: (i: Intent) => void; aiEnabled: boolean }) {
  return (
    <section className="intent" aria-labelledby="intent-title">
      <h1 id="intent-title" className="intent-title">What would you like to do?</h1>
      <div className="intent-options">
        {OPTIONS.filter((o) => o.id !== "describe" || aiEnabled).map((o) => (
          <button key={o.id} type="button" className="card intent-option" onClick={() => onChoose(o.id)}>
            <span className="intent-icon" aria-hidden="true">{o.icon}</span>
            <span>
              <b>{o.title}</b>
              <span className="intent-text">{o.text}</span>
            </span>
            <span className="intent-arrow" aria-hidden="true">›</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export const INTENT_LABEL: Record<Intent, string> = {
  pick: "I know where I'm going",
  weekends: "Weekend planner",
  alerts: "Annual leave alerts",
  wayhome: "Find my way home",
  globe: "Explore the globe",
  anywhere: "Surprise me",
  describe: "Describe my trip",
};
