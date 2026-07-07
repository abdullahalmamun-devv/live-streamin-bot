const { fetchChannels } = require('./channel-fetcher');

async function testKeys() {
  const { channels } = await fetchChannels('2cc4cff37c894e29123223846d5310ee', true);
  for (const ch of channels) {
    if (ch.keyId || ch.keyValue) {
      console.log(`Channel: ${ch.name}`);
      console.log(`KeyId: ${ch.keyId}`);
      console.log(`KeyValue: ${ch.keyValue}`);
      console.log('---');
    }
  }
}
testKeys();
