/* Starting points for notes: [name, (context) => text]. context: { title, date } */
export const TEMPLATES = [
  ["To-do list", ({ date }) => `# To do, ${date}\n\n- [ ] \n- [ ] \n- [ ] \n`],
  ["Cornell notes", ({ title, date }) => `# ${title || "Topic"}\n\n${date}\n\n| Questions | Notes |\n| --- | --- |\n|  |  |\n|  |  |\n|  |  |\n\n## Summary\n\n\n`],
  ["Meeting", ({ date }) => `# Meeting, ${date}\n\n**People:** \n\n## Topics\n\n- \n\n## Decisions\n\n- \n\n## Next steps\n\n- [ ] Who, what, when\n`],
  ["Book summary", ({ title }) => `# ${title || "Title"}\n\n**Author:** \n**In one sentence:** \n\n## Main ideas\n\n1. \n2. \n3. \n\n## Best quotes\n\n> \n\n## What I will do with it\n\n- [ ] \n\n**Rating:** /5\n`],
  ["Literature review", ({ title }) => `# ${title || "Paper"}\n\n**Authors, year:** \n**Question:** \n**Method:** \n**Sample or data:** \n\n## Findings\n\n- \n\n## Strengths and limits\n\n| Strengths | Limits |\n| --- | --- |\n|  |  |\n\n## How it relates to my work\n\n\n\n## To follow up\n\n- [ ] \n`],
];
