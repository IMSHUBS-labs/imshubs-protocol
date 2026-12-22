// Starting points for deal terms. Anything in [square brackets] is a blank to fill in, and a deal
// cannot be opened while one is left. A platform can use its own list.
export const TEMPLATES = [
  { id: "blank", name: "Start from blank", item: "", doneWhen: "", proof: "", revisions: 0, quantity: "", maxDays: "" },
  {
    id: "design", name: "Design or digital file", item: "[what you are designing]",
    doneWhen: "The files open, are in [format], and match this brief: [size, colours, text to include].",
    proof: "The final files, recorded by fingerprint.", revisions: 2, quantity: 1, maxDays: 7,
  },
  {
    id: "writing", name: "Writing or translation", item: "[what is being written]",
    doneWhen: "The text covers [topics], is about [number] words, and is the seller's own work.",
    proof: "The final document, recorded by fingerprint.", revisions: 1, quantity: 1, maxDays: 5,
  },
  {
    id: "service", name: "Service or task", item: "[the task]",
    doneWhen: "All of these are finished: [list each result the buyer can check].",
    proof: "[screenshots, a link or a report] showing each result.", revisions: 0, quantity: 1, maxDays: 7,
  },
  {
    id: "agent", name: "Task between AI agents", item: "[the output, such as a data file]",
    doneWhen: "The output has [number] records in [format] and passes this check: [the check].",
    proof: "The output file, recorded by fingerprint.", revisions: 0, quantity: 1, maxDays: 1,
  },
  {
    id: "goods", name: "Physical goods", item: "[the product and model]",
    doneWhen: "The goods arrive in [condition] and match this description: [details].",
    proof: "The courier's tracking number and proof of delivery.", revisions: 0, quantity: 1, maxDays: 14,
  },
];
