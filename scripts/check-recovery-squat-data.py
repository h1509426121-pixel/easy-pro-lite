"""Offline check of the app's observed-rep strength metric, not recovery time.

python3 scripts/check-recovery-squat-data.py features_participant.csv lpt_curves.csv.gz
Requires Node >=22.15. Inputs are the original data/raw files at the revision below.
Source: Achermann BB, Drewek A, Seiler J, Frey M, Lorenzetti SR. Velocity based
Strength Training: A Comparison of Models to Monitor Proximity to Failure (in review).
https://github.com/acbasil/temporary_squat/tree/c4c11d9ab99f992e969f6f317de7b274b0c8f7cb0
CC BY 4.0, https://creativecommons.org/licenses/by/4.0/
Adaptation: match session pairs, restrict to identical kg, and summarize changes
using Easy Pro's estimate1RM without imputed RIR. No training dates are available.
"""
import argparse
import csv
import gzip
import hashlib
import json
import statistics
import subprocess
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FEATURES_SHA = '38e0504c59352ff562e088ba9663053f9078490e2b7f7f1a34ca774b58877d5e'
CURVES_SHA = '0d42a7f4496fd041d7c1a01fc7ab5eced49af88ffa212a8ab710c523606243fa'


def key(row):
    return int(row['participant_id']), int(row['session']), row['exercise_id'], int(row['repetition'])


def paired_sets(features, curves):
    # Study preprocessing from 01_processing.py and exclusions from 02_descriptive.R.
    with features.open(encoding='utf-8') as f:
        weights = {key(row): float(row['load']) for row in csv.DictReader(f)
                   if row['exercise_id'] in ('all70', 'all80', 'all90')}
    omitted = {(13, 1, 'all70', 12), (13, 1, 'all70', 13), (43, 1, 'all80', 9)}
    sets = defaultdict(dict)
    with gzip.open(curves, 'rt', encoding='utf-8') as f:
        for row in csv.DictReader(f):
            index = key(row)
            person, session, load, rep = index
            if index not in weights or index in omitted or person in (14, 28):
                continue
            if (person, session, load) == (21, 2, 'all70'):
                rep -= 1  # Recording indexed 2–15, performed 14 reps.
            sets[person, session, load][rep] = weights[index]
    for reps in sets.values():
        if set(reps) != set(range(1, len(reps) + 1)) or len(set(reps.values())) != 1:
            raise ValueError('测试组次数或负重不一致')
    for (person, session, load), first in sets.items():
        second = sets.get((person, 2, load))
        if session == 1 and second:
            yield person, first[1], second[1], len(first), len(second)


def estimate_pairs(rows):
    # Match the app's JSON imports under Node. Only kg and rep counts enter Node.
    script = """
      import { registerHooks } from 'node:module'
      import { readFileSync } from 'node:fs'
      const hook = registerHooks({
        load(url, ctx, next) {
          return next(url, url.endsWith('.json') ? {...ctx, importAttributes:{type:'json'}} : ctx)
        },
      })
      const { estimate1RM } = await import('./src/core/analyticsEngine.js')
      hook.deregister()
      const rows = JSON.parse(readFileSync(0, 'utf8'))
      console.log(JSON.stringify(rows.map(([kg,a,b]) =>
        [estimate1RM(kg,a).epley, estimate1RM(kg,b).epley])))
    """
    result = subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT,
                            input=json.dumps(rows), text=True, check=True, capture_output=True)
    return json.loads(result.stdout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('features', type=Path)
    parser.add_argument('curves', type=Path)
    args = parser.parse_args()
    for path, digest in [(args.features, FEATURES_SHA), (args.curves, CURVES_SHA)]:
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            parser.error('请使用脚本注明版本的两份本地原始数据，文件缺失或校验未通过。')
    pairs = list(paired_sets(args.features, args.curves))
    matched = [(p, kg, a, b) for p, kg, other, a, b in pairs if kg == other]
    scores = estimate_pairs([(kg, a, b) for _, kg, a, b in matched])
    changes = [(b - a) / a for a, b in scores if a is not None and b is not None]
    valid_people = {row[0] for row, score in zip(matched, scores) if None not in score}
    print(json.dumps({
        '数据来源': 'Achermann 等，深蹲力竭测试，两次测量，CC BY 4.0',
        '相同相对负荷': {'人数': len({row[0] for row in pairs}), '配对数': len(pairs)},
        '同时满足相同公斤数': {
            '人数': len({row[0] for row in matched}), '配对数': len(matched),
            '次数相差至少两次': sum(abs(a - b) >= 2 for _, _, a, b in matched),
        },
        '其中两次均可计算Epley估计值': {
            '人数': len(valid_people), '配对数': len(changes), '排除高次数配对': len(matched) - len(changes),
            '下降超过5%': sum(v < -0.05 for v in changes), '提高超过5%': sum(v > 0.05 for v in changes),
            '绝对变化率中位数（%）': round(statistics.median(map(abs, changes)) * 100, 2),
        },
        '限制': '同一人可有多个配对。5%仅作描述。只有两次测试且缺少时间间隔，无法验证恢复用时、个人校准或颜色建议。',
    }, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
