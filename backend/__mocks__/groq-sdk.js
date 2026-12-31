// Stands in for the Groq SDK: tests that need an answer replace `create`
class Groq {
  constructor() {
    this.chat = { completions: { create: Groq.create } };
  }
}
Groq.create = (...args) => Groq.handler(...args);
Groq.handler = async () => {
  throw new Error('The LLM is not available in unit tests');
};
module.exports = Groq;
module.exports.default = Groq;
