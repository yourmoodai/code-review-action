module.exports = async function author_gate(args) {
  return (await require('../policy/review_policy.cjs').authorization(args, args.pr)).authorized;
};
