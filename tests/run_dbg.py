import sys, faulthandler
sys.path.insert(0, ".")
faulthandler.dump_traceback_later(5, repeat=True)
exec(open("../tests/debug_perf.py", encoding="utf-8").read())
