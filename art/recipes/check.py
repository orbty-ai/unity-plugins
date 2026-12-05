from PIL import Image
from pathlib import Path
import hashlib,json,re,subprocess,sys
root=Path(__file__).parent
def check(row):
 p=root/row["file"]
 if not p.exists():return {"status":"NOT_RUN","reason":"No generated output"}
 i=Image.open(p); text=subprocess.run(["tesseract",str(p),"stdout","--psm","11"],capture_output=True,text=True,check=True).stdout
 bad=re.findall(r"orca|ailton|cardozo|/Users/|[\w.+-]+@[\w.-]+\.[a-z]{2,}",text,re.I)
 errors=[]
 if i.size!=(row["width"],row["height"]):errors.append("dimensions")
 if i.format!="PNG" or i.mode!="RGB" or not i.info.get("icc_profile"):errors.append("PNG RGB sRGB")
 if p.stat().st_size>1000000:errors.append("size")
 if bad:errors.append("forbidden OCR text")
 if not row.get("alt"):errors.append("missing alt")
 return {"status":"FAIL" if errors else "PASS","errors":errors,"sha256":hashlib.sha256(p.read_bytes()).hexdigest(),"bytes":p.stat().st_size,"ocr":text}
if __name__=="__main__":
 rows=json.load(open(sys.argv[1])); result={r["id"]:check(r) for r in rows}; (root/"checks.json").write_text(json.dumps(result,indent=2));print(json.dumps({k:v["status"] for k,v in result.items()},indent=2))
