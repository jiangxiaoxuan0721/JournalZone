#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
JournalZone 数据构建脚本
========================
把数据 zip 中的 6 个 Excel（中科院2025 / JCR2025 / 新锐2026 / 新锐2026会议 /
CCF推荐目录2026 / CCF计算领域分级目录2025）清洗、合并为前端可离线加载的
assets/js/data.js（window.JZ_DATA = {...}）。

用法:
    python tools/build_data.py [zip路径]
    (默认使用下载目录中的数据 zip)

依赖: pandas, openpyxl (仅构建期需要；网页本身零依赖、可离线)
"""

import io
import json
import re
import sys
import datetime
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

DEFAULT_ZIP = r"C:\Users\33354\Downloads\124fd89832b983ec107a7db5d3902347_5066205747620561935_m(1).zip"
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets" / "js" / "data.js"

CJK_RE = re.compile(r"[\u4e00-\u9fff]")
WOX_RE = re.compile(r"(SCIE|SSCI|AHCI|ESCI)")

# ---------------------------------------------------------------- helpers ---

def clean(v):
    """None/NaN/空白/'-' 统一清洗为 None，其余转为 strip 后的 str。"""
    if v is None:
        return None
    if isinstance(v, float) and np.isnan(v):
        return None
    s = str(v).strip()
    if not s or s in {"-", "—", "/", "–"}:
        return None
    return s


def issn_key(v):
    s = clean(v)
    if not s:
        return None
    k = re.sub(r"[^0-9X]", "", s.upper())
    return k if len(k) >= 8 else None


def cn_key(v):
    s = clean(v)
    if not s:
        return None
    k = re.sub(r"[^0-9A-Z]", "", s.upper())
    return ("CN:" + k) if k else None


def name_key(v, min_len=5):
    """刊名规范键: 大写 + 去掉所有非字母数字。太短的键丢弃以免误合并。"""
    s = clean(v)
    if not s:
        return None
    k = re.sub(r"[^0-9A-Z]", "", s.upper())
    return k if len(k) >= min_len else None


def parse_cas_zone(v):
    """'4 [625/778]' -> (4, '625/778'); '4' -> (4, None)"""
    s = clean(v)
    if not s:
        return None, None
    m = re.match(r"^(\d)\s*(?:\[(.+?)\])?$", s)
    if not m:
        return None, None
    return int(m.group(1)), m.group(2)


def parse_xr_zone(v):
    s = clean(v)
    if not s:
        return None
    m = re.match(r"^(\d)", s)
    return int(m.group(1)) if m else None

def parse_bool_cn(v):
    """是/否、Top/— 等映射为 1/0/None。"""
    s = clean(v)
    if s is None:
        return None
    u = s.upper()
    if u in ("是", "TOP", "Y", "YES", "TRUE", "1"):
        return 1
    if u in ("否", "NO", "N", "FALSE", "0", "—", "-"):
        return 0
    return None


def split_en_zh(v):
    """'MATERIALS SCIENCE, MULTIDISCIPLINARY 材料科学：综合' -> (en, zh)"""
    s = clean(v)
    if not s:
        return None, None
    m = CJK_RE.search(s)
    if m:
        i = m.start()
        return (s[:i].strip(" ,，") or None), (s[i:].strip() or None)
    return s, None


def to_float(v):
    s = clean(v)
    if not s:
        return None
    try:
        return round(float(s), 3)
    except ValueError:
        return None


class DSU:
    def __init__(self):
        self.p = {}

    def find(self, x):
        p = self.p
        if x not in p:
            p[x] = x
            return x
        r = x
        while p[r] != r:
            r = p[r]
        while p[x] != r:
            p[x], x = r, p[x]
        return r

    def union(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.p[ra] = rb

    def groups(self):
        out = {}
        for x in self.p:
            out.setdefault(self.find(x), []).append(x)
        return out


# ------------------------------------------------------------ source data ---

ENTRIES = []   # 期刊侧条目: {ids, nk, src, d}
CONFS = []     # 会议侧条目


def add_entry(ids, nk, src, d):
    ENTRIES.append({"ids": {x for x in ids if x}, "nk": nk, "src": src, "d": d})

def load_jcr(df):
    n = 0
    for row in df.itertuples(index=False):
        name = clean(row[0])
        ids = {x for x in (issn_key(row[1]), issn_key(row[2])) if x}
        if not name and not ids:
            continue
        jc = {"w": clean(row[3]), "c": []}
        f = to_float(row[4])
        if f is not None:
            jc["f"] = f
        for k in range(6):
            cat = clean(row[5 + k * 3])
            if not cat:
                continue
            q = clean(row[6 + k * 3])
            q = int(q[1]) if q and q[:1] in "1234" else None
            rk = clean(row[7 + k * 3])
            # ????? Q ??, ???????? (ceil(r/n*4), ? 1-4)
            if q is None and rk:
                m = re.match(r"^(\d+)\s*/\s*(\d+)$", rk)
                if m and int(m.group(2)) > 0:
                    q = min(4, max(1, -(-int(m.group(1)) * 4 // int(m.group(2)))))
            jc["c"].append([cat, q, rk])
        add_entry(ids, name_key(name), "JCR",
                  {"n": name, "i": clean(row[1]), "e": clean(row[2]), "jc": jc})
        n += 1
    return n


def load_cas(df):
    n = 0
    for row in df.itertuples(index=False):
        name = clean(row[0])
        ids = set()
        iss = clean(row[2])
        if iss:
            for p in iss.split("/")[:2]:
                k = issn_key(p)
                if k:
                    ids.add(k)
        if not name and not ids:
            continue
        ca = {}
        major = clean(row[8])
        if major:
            ca["m"] = major
        z, r = parse_cas_zone(row[9])
        if z:
            ca["z"] = z
        if r:
            ca["r"] = r
        if parse_bool_cn(row[10]) == 1:
            ca["t"] = 1
        wos = clean(row[6])
        if wos:
            ca["w"] = wos
        if parse_bool_cn(row[3]) == 1:
            ca["rv"] = 1
        if parse_bool_cn(row[5]) == 1:
            ca["oa"] = 1
        tags = [t.strip() for t in re.split(r"[;；]", clean(row[7]) or "") if t.strip()]
        if tags:
            ca["tg"] = tags[:4]
            if any("预警" in t for t in tags):
                ca["wn"] = 1
        subs = []
        for k in range(6):
            en, zh = split_en_zh(row[11 + k * 2])
            q, rk = parse_cas_zone(row[12 + k * 2])
            if en or zh:
                subs.append([en, zh, q, rk])
        if subs:
            ca["s"] = subs[:6]
        i = e = None
        if iss:
            parts = [p.strip() for p in iss.split("/")]
            i = parts[0] or None
            e = parts[1] if len(parts) > 1 else None
        add_entry(ids, name_key(name), "CAS",
                  {"n": name, "i": i, "e": e, "ca": ca or None})
        n += 1
    return n

def load_xr(df):
    n = 0
    for row in df.itertuples(index=False):
        name = clean(row[0])
        ids = {x for x in (issn_key(row[6]), issn_key(row[7]), cn_key(row[5])) if x}
        if not name and not ids:
            continue
        xr = {}
        z = parse_xr_zone(row[15])
        if z:
            xr["z"] = z
        if parse_bool_cn(row[16]) == 1:
            xr["t"] = 1
        if clean(row[14]):
            xr["m"] = clean(row[14])
        if clean(row[13]):
            xr["me"] = clean(row[13])
        e2, z2 = clean(row[17]), clean(row[18])
        if e2 or z2:
            xr["m2"] = [e2, z2, parse_xr_zone(row[19]),
                        1 if parse_bool_cn(row[20]) == 1 else None]
        subs = []
        for k in range(6):
            en, zh = clean(row[21 + k * 3]), clean(row[22 + k * 3])
            q = parse_xr_zone(row[23 + k * 3])
            if en or zh:
                subs.append([en, zh, q])
        if subs:
            xr["s"] = subs[:6]
        if clean(row[11]):
            xr["db"] = clean(row[11])
        if clean(row[10]):
            xr["ty"] = clean(row[10])
        if clean(row[2]):
            xr["wr"] = clean(row[2])
        add_entry(ids, name_key(name), "XR",
                  {"n": name, "i": clean(row[6]), "e": clean(row[7]),
                   "z": clean(row[4]), "p": clean(row[8]),
                   "l": clean(row[9]), "xr": xr or None})
        n += 1
    return n


def load_ccf(df):
    nj = nc = 0
    for row in df.itertuples(index=False):
        abbr, name = clean(row[0]), clean(row[1])
        pub, url, field = clean(row[3]), clean(row[4]), clean(row[5])
        kind, rank = clean(row[6]), clean(row[7])
        r = rank[:1] if rank else None
        cf = {"r": r, "f": field, "u": url}
        if kind and "会议" in kind:
            CONFS.append({"nka": name_key(abbr, 3), "nkn": name_key(name, 3),
                          "a": abbr, "n": name, "cf": cf})
            nc += 1
        else:
            add_entry([], name_key(name), "CCF",
                      {"n": name, "a": abbr, "p": pub, "cf": cf})
            nj += 1
    return nj, nc


def load_t(df):
    n = 0
    for row in df.itertuples(index=False):
        zh, name = clean(row[0]), clean(row[1])
        ids = {x for x in (cn_key(row[2]),) if x}
        if not name and not zh:
            continue
        add_entry(ids, name_key(name), "T",
                  {"n": name, "z": zh, "o": clean(row[4]), "l": clean(row[3]),
                   "t": clean(row[6])})
        n += 1
    return n


def load_xr_conf(df):
    n = 0
    for row in df.itertuples(index=False):
        abbr, name = clean(row[0]), clean(row[1])
        if not name and not abbr:
            continue
        xr = {"z": parse_xr_zone(row[2])}
        if parse_bool_cn(row[3]) == 1:
            xr["t"] = 1
        if clean(row[4]):
            xr["u"] = clean(row[4])
        CONFS.append({"nka": name_key(abbr, 3), "nkn": name_key(name, 3),
                      "a": abbr, "n": name, "xr": xr})
        n += 1
    return n

# ------------------------------------------------------------- merging -----

def merge_journals():
    """并查集合并: Pass A 按 ISSN/CN 精确合并; Pass B 辅助源(CCF/T)按刊名挂载;
    Pass C 单源主数据(JCR/CAS/XR)按刊名互相合并。"""
    dsu = DSU()
    for i in range(len(ENTRIES)):
        dsu.find(i)
    id_map = {}
    for i, e in enumerate(ENTRIES):
        for k in e["ids"]:
            id_map.setdefault(k, []).append(i)
    for lst in id_map.values():
        for j in lst[1:]:
            dsu.union(lst[0], j)
    comp = dsu.groups()

    def srcs_of(idxs):
        return {ENTRIES[i]["src"] for i in idxs}

    # nkey -> 拥有主数据(JCR/CAS/XR)的组件根
    nk_main = {}
    for root, idxs in comp.items():
        if srcs_of(idxs) - {"CCF", "T"}:
            nks = {ENTRIES[i]["nk"] for i in idxs if ENTRIES[i]["nk"]}
            for nk in nks:
                nk_main.setdefault(nk, set()).add(root)

    # Pass B: 仅含 CCF/T 的组件 -> 挂到唯一同名主组件
    for root, idxs in list(comp.items()):
        if srcs_of(idxs) <= {"CCF", "T"}:
            targets = set()
            for nk in {ENTRIES[i]["nk"] for i in idxs if ENTRIES[i]["nk"]}:
                cand = nk_main.get(nk, set()) - {root}
                if len(cand) == 1:
                    targets |= cand
            if len(targets) == 1:
                dsu.union(root, next(iter(targets)))
    comp = dsu.groups()

    # Pass C: 同名且各自只有一个主数据源的组件互相合并
    by_nk = {}
    for root, idxs in comp.items():
        srcs = srcs_of(idxs)
        if len(srcs) == 1 and srcs <= {"JCR", "CAS", "XR", "CCF", "T"}:
            nk = next((ENTRIES[i]["nk"] for i in idxs if ENTRIES[i]["nk"]), None)
            if nk:
                by_nk.setdefault(nk, []).append(root)
    for roots in by_nk.values():
        uniq = {dsu.find(r) for r in roots}
        if 1 < len(uniq) <= 4:
            first = next(iter(uniq))
            for r in uniq:
                dsu.union(first, r)
    return dsu.groups()


N_PRIO = ["CAS", "XR", "JCR", "CCF", "T"]


def build_records(groups):
    records = []
    n_multi = 0
    for idxs in groups.values():
        by_src = {}
        for i in idxs:
            by_src.setdefault(ENTRIES[i]["src"], []).append(ENTRIES[i]["d"])
        if len(by_src) > 1:
            n_multi += 1

        def pick(field):
            for s in N_PRIO:
                for d in by_src.get(s, ()):
                    if d.get(field):
                        return d[field]
            return None

        n_val = pick("n")
        z_val = pick("z")
        if not n_val and not z_val:
            continue
        if not n_val:               # 纯中文期刊（如 T 目录中文刊）: 用中文刊名做主名
            n_val, z_val = z_val, None
        rec = {"n": n_val}
        if z_val:
            rec["z"] = z_val
        if pick("a"):
            rec["a"] = pick("a")
        if pick("c"):
            rec["c"] = pick("c")
        if pick("o"):
            rec["o"] = pick("o")
        if pick("p"):
            rec["p"] = pick("p")
        if pick("l"):
            rec["l"] = pick("l")
        # ISSN/EISSN 显示值: JCR -> CAS -> XR -> T
        i, e = None, None
        for s in ("JCR", "CAS", "XR", "T"):
            for d in by_src.get(s, ()):
                if not i and d.get("i"):
                    i = d["i"]
                if not e and d.get("e"):
                    e = d["e"]
        if i:
            rec["i"] = i
        if e:
            rec["e"] = e
        # 子系统
        ca = next((d["ca"] for d in by_src.get("CAS", ()) if d.get("ca")), None)
        if ca:
            rec["ca"] = ca
        jc = next((d["jc"] for d in by_src.get("JCR", ()) if d.get("jc")), None)
        if jc:
            rec["jc"] = jc
        xr = next((d["xr"] for d in by_src.get("XR", ()) if d.get("xr")), None)
        if xr:
            rec["xr"] = xr
        cf = next((d["cf"] for d in by_src.get("CCF", ()) if d.get("cf")), None)
        if cf:
            rec["cf"] = cf
        t = next((d["t"] for d in by_src.get("T", ()) if d.get("t")), None)
        if t:
            rec["t"] = t
        # 派生字段: 主分类 / WoS 收录 token / 最佳 JCR 分区
        mg = (ca or {}).get("m") or (xr or {}).get("m")
        if mg:
            rec["mg"] = mg
        toks = set()
        for w in ((ca or {}).get("w"), (jc or {}).get("w"), (xr or {}).get("db")):
            if w:
                toks |= set(WOX_RE.findall(w.upper()))
        if toks:
            rec["ws"] = " ".join(sorted(toks))
        qs = [q for cat, q, rk in (jc or {}).get("c", []) if q]
        if qs:
            rec["jq"] = min(qs)
        records.append(rec)
    return records, n_multi


def merge_conferences():
    # 键歧义检测: 同一来源内出现 >1 次的键不可用于匹配;
    # 跨来源(CCF vs 新锐)相同的键正是要合并的目标
    cnt_a, cnt_n = {}, {}
    for c in CONFS:
        src = "cf" if "cf" in c else "xr"
        if c["nka"]:
            d = cnt_a.setdefault(c["nka"], {})
            d[src] = d.get(src, 0) + 1
        if c["nkn"]:
            d = cnt_n.setdefault(c["nkn"], {})
            d[src] = d.get(src, 0) + 1

    def usable(cnt, key, src):
        if not key:
            return False
        d = cnt.get(key, {})
        return all(v <= 1 for v in d.values())

    by_a, by_n, out = {}, {}, []
    for c in CONFS:
        hit = None
        src = "cf" if "cf" in c else "xr"
        ka = c["nka"] if usable(cnt_a, c["nka"], src) else None
        kn = c["nkn"] if usable(cnt_n, c["nkn"], src) else None
        if ka and ka in by_a:
            hit = by_a[ka]
        elif kn and kn in by_n:
            hit = by_n[kn]
        if hit is None:
            rec = {"n": c["n"] or c["a"], "a": c["a"]}
            if "cf" in c:
                rec["cf"] = c["cf"]
            if "xr" in c:
                rec["xr"] = c["xr"]
            out.append(rec)
            if ka:
                by_a[ka] = rec
            if kn:
                by_n[kn] = rec
        else:
            if "cf" in c:
                hit["cf"] = c["cf"]
            if "xr" in c and "xr" not in hit:
                hit["xr"] = c["xr"]
            if c["a"] and not hit.get("a"):
                hit["a"] = c["a"]
    return out

# ------------------------------------------------------------------ main ---

def main():
    zip_path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_ZIP
    t0 = datetime.datetime.now()
    print(f"[1/5] 读取数据包: {zip_path}")
    zf = zipfile.ZipFile(zip_path)
    names = {Path(i.filename).name: i.filename for i in zf.infolist()}

    def xlsx(base):
        return pd.read_excel(io.BytesIO(zf.read(names[base])), header=0)

    print("[2/5] 解析 6 个 Excel ...")
    n_jcr = load_jcr(xlsx("JCR2025.xlsx"))
    n_cas = load_cas(xlsx("中科院2025.xlsx"))
    n_xr = load_xr(xlsx("新锐2026.xlsx"))
    n_ccfj, n_ccfc = load_ccf(xlsx("CCF推荐目录2026.xlsx"))
    n_t = load_t(xlsx("CCF计算领域分级目录2025.xlsx"))
    n_xrc = load_xr_conf(xlsx("新锐2026（会议）.xlsx"))
    print(f"      JCR={n_jcr}  CAS={n_cas}  XR={n_xr}  CCF刊={n_ccfj} "
          f"CCF会={n_ccfc}  T目录={n_t}  新锐会={n_xrc}  条目总数={len(ENTRIES)}")

    print("[3/5] 并查集合并 ...")
    groups = merge_journals()
    journals, n_multi = build_records(groups)
    conferences = merge_conferences()
    stat = lambda arr, k: sum(1 for r in arr if k in r)
    print(f"      合并后期刊 {len(journals)} 条（跨源关联 {n_multi} 条），会议 {len(conferences)} 条")
    for label, arr, key in (("中科院", journals, "ca"), ("JCR", journals, "jc"),
                            ("新锐", journals, "xr"), ("CCF刊", journals, "cf"),
                            ("T分级", journals, "t")):
        n = stat(arr, key)
        print(f"      含{label}: {n}")

    print("[4/5] 序列化 data.js ...")
    meta = {
        "gen": t0.strftime("%Y-%m-%d %H:%M"),
        "zip": Path(zip_path).name,
        "src": {"JCR": n_jcr, "CAS": n_cas, "XR": n_xr,
                "CCF刊": n_ccfj, "CCF会": n_ccfc, "T目录": n_t, "新锐会": n_xrc},
    }
    js = json.dumps({"meta": meta, "journals": journals,
                     "conferences": conferences},
                    ensure_ascii=False, separators=(",", ":"))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("/* 本文件由 tools/build_data.py 生成，请勿手改。\n"
                   "   期刊记录字段: n名 z中文 a缩写 i ISSN e EISSN c CN o主办 p出版 l语种\n"
                   "   mg主分类 ca中科院{z分区r排名tTop m大类 w收录 rv综述 oa OA tg标注 wn预警 s小类}\n"
                   "   jc JCR{f影响因子 w收录 c[[分类,分区,排名]]} jq最佳分区\n"
                   "   xr 新锐{z分区 tTop m大类 me大类英文 m2二大类 s小类 db收录 ty类型 wr标记}\n"
                   "   cf CCF{r等级 f领域 u网址} t T分级 ws WoS收录 jq 最佳分区 */\n"
                   "window.JZ_DATA=" + js + ";\n", encoding="utf-8")
    size_mb = OUT.stat().st_size / 1048576
    print(f"      写出 {OUT}  ({size_mb:.1f} MB)")

    print("[5/5] 抽查样本 ...")
    def show(pred, tag):
        for r in journals:
            if pred(r):
                print(f"      [{tag}] {json.dumps(r, ensure_ascii=False)[:220]}")
                return
        print(f"      [{tag}] 未找到")
    show(lambda r: r["n"].upper() == "NATURE", "Nature")
    show(lambda r: r["n"].upper() == "SCIENCE" , "Science")
    show(lambda r: r.get("a") == "TPAMI", "TPAMI")
    show(lambda r: r.get("t") == "T1", "T1期刊")
    show(lambda r: "计算机学报" in (r.get("z") or r.get("n") or ""), "中文T期刊")
    cvpr = next((c for c in conferences if (c.get("a") or "") == "CVPR"), None)
    if cvpr:
        print(f"      [会议CVPR] {json.dumps(cvpr, ensure_ascii=False)[:220]}")
    for c in conferences[:3]:
        print(f"      [会议] {json.dumps(c, ensure_ascii=False)[:200]}")

    print(f"完成，用时 {(datetime.datetime.now()-t0).total_seconds():.1f}s")


if __name__ == "__main__":
    main()





