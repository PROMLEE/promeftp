// Reject alternate streams, device aliases and separators before joining remote names to a local path.
function validLeaf(name) {
  return typeof name === 'string' && name.length > 0 && !/[\\/:*?"<>|\x00-\x1f]|[ .]$/.test(name) &&
    !/^(?:con|prn|aux|nul|conin\$|conout\$|(?:lpt|com)[0-9¹²³]) *(?:\.|$)/i.test(name);
}
module.exports = { validLeaf };
