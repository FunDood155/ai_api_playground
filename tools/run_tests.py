"""Portable offline unittest entry point for the tests/ directory."""
import argparse
from contextlib import ExitStack
from pathlib import Path
import socket
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
TESTS_DIR = ROOT / 'tests'
QUICK = (
    'test_reliability.py',
    'test_reliability_boundaries.py',
    'test_completion_activation.py',
    'test_model_fallback.py',
    'test_test_support.py',
)


def deny_network(*args, **kwargs):
    raise AssertionError('Offline tests attempted a network connection')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--quick', action='store_true', help='Run focused reliability/infrastructure tests')
    parser.add_argument('--repeat', type=int, default=1, choices=range(1, 6), metavar='1..5')
    args = parser.parse_args(argv)
    for name in ('app.py', 'backend/model_fallback.py', 'backend/security_controls.py'):
        compile((ROOT / name).read_text(encoding='utf-8'), name, 'exec')
    patterns = QUICK if args.quick else ('test_*.py',)
    with ExitStack() as guard:
        # Keep discovery paths local to this run, including when main() is called by a test.
        guard.enter_context(patch.object(sys, 'path', [str(ROOT), str(TESTS_DIR), *sys.path]))
        guard.enter_context(patch.object(socket, 'create_connection', deny_network))
        guard.enter_context(patch.object(socket.socket, 'connect', deny_network))
        guard.enter_context(patch.object(socket.socket, 'connect_ex', deny_network))
        for run in range(args.repeat):
            print(f'Offline pass {run + 1}/{args.repeat}', flush=True)
            loader = unittest.TestLoader()
            suite = unittest.TestSuite(loader.discover(str(TESTS_DIR), pattern=pattern)
                                       for pattern in patterns)
            result = unittest.TextTestRunner(verbosity=2).run(suite)
            if not result.wasSuccessful():
                return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
