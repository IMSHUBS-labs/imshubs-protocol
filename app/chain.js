// Reads the chain for every page. Nothing here needs a wallet or a key.
import { createPublicClient, custom, http, parseAbi, sepolia } from "./vendor/viem.js";
import { OUTCOMES, REPUTATION_ABI } from "./abi.js";

const repAbi = parseAbi(REPUTATION_ABI);
export const eventOf = (abi, name) => abi.find((x) => x.type === "event" && x.name === name);

// Reads try each RPC in turn. Only network, timeout and rate-limit failures move to the next one;
// an answer from the chain (including a revert) is returned as it is.
function failover(cfg) {
  const transports = [cfg.rpc, ...(cfg.rpcFallbacks || [])].map((u) => http(u)({ chain: sepolia, retryCount: 0, timeout: 8000 }));
  return custom({
    async request(args) {
      let last;
      for (const t of transports) {
        try { return await t.request(args); }
        catch (e) {
          if (e?.name === "RpcRequestError" || e?.name === "ContractFunctionRevertedError") throw e;
          last = e;
        }
      }
      throw last;
    },
  });
}

export function openChain(cfg) {
  // Names on an older ENS deployment are read through that deployment's resolver (set in config.json).
  const chain = cfg.ensUniversalResolver
    ? { ...sepolia, contracts: { ...sepolia.contracts, ensUniversalResolver: { ...sepolia.contracts?.ensUniversalResolver, address: cfg.ensUniversalResolver } } }
    : sepolia;
  const pub = createPublicClient({ chain, transport: failover(cfg) });

  // Finds past events. Public endpoints limit how far one request can look, so it falls back to windows.
  const LOG_WINDOW = 10000n, LOOKBACK = 150000n;
  async function findLogs({ address, event, args, max = Infinity, since = cfg.deployBlock }) {
    const latest = await pub.getBlockNumber({ cacheTime: 0 });
    const floor = since ? BigInt(since) : latest > LOOKBACK ? latest - LOOKBACK : 0n;
    try { return (await pub.getLogs({ address, event, args, fromBlock: floor, toBlock: "latest" })).slice(-max); }
    catch {
      let logs = [];
      for (let to = latest; to >= floor && logs.length < max; to -= LOG_WINDOW) {
        const from = to - LOG_WINDOW + 1n > floor ? to - LOG_WINDOW + 1n : floor;
        logs = (await pub.getLogs({ address, event, args, fromBlock: from, toBlock: to })).concat(logs);
        if (from === 0n) break;
      }
      return logs.slice(-max);
    }
  }

  // One reputation registry: the real one, or the practice one used by the demo.
  function openRegistry(address, since = cfg.deployBlock) {
    const read = (functionName, args = []) => pub.readContract({ address, abi: repAbi, functionName, args });
    const names = {};
    const nameOf = (p) => (names[p] ??= read("platformName", [p]).catch(() => ""));
    return {
      read,
      async standing(user) {
        const [score, record] = await Promise.all([read("getReputation", [user]), read("getRecord", [user])]);
        const losses = record.disputesLost + record.defaulted;
        return { score, record, losses, outcomes: record.completed + record.disputesWon + losses };
      },
      async history(user, max = 8) {
        const logs = (await findLogs({ address, event: eventOf(repAbi, "ReputationUpdated"), args: { user }, max, since })).reverse();
        return Promise.all(logs.map(async (l) => {
          const [block, platformName] = await Promise.all([pub.getBlock({ blockNumber: l.blockNumber }).catch(() => null), nameOf(l.args.platform)]);
          return {
            outcome: OUTCOMES[l.args.outcome], score: l.args.newScore, platform: l.args.platform, platformName, contextHash: l.args.contextHash,
            time: block ? new Date(Number(block.timestamp) * 1000) : null, tx: l.transactionHash,
          };
        }));
      },
    };
  }
  return { pub, findLogs, openRegistry };
}
