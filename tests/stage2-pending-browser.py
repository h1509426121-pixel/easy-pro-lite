"""Legacy incomplete row lifecycle is covered with actual fresh/upgrade
browser scenarios in no-training-debt-browser.py. This entrypoint remains
usable by existing acceptance scripts."""
from pathlib import Path
import runpy
runpy.run_path(str(Path(__file__).with_name('no-training-debt-browser.py')),run_name='__main__')
