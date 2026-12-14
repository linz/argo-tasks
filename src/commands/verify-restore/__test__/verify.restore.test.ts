import type { HeadObjectCommand, HeadObjectCommandOutput } from '@aws-sdk/client-s3';
import { fsa } from '@chunkd/fs';
import type { AwsS3CredentialProvider, FsAwsS3 } from '@chunkd/fs-aws';
import assert from 'node:assert';
import { describe, it } from 'node:test';

import { logger } from '../../../log.ts';
import {
  decodeFormUrlEncoded,
  fetchPendingRestoredObjectPaths,
  fetchResultKeysFromReport,
  isRestoreCompleted,
  parseReportResult,
  sendHeadObject,
} from '../verify.restore.ts';

describe('fetchResultKeysFromReport', () => {
  it('returns keys for succeeded results', () => {
    const report = {
      Results: [
        { TaskExecutionStatus: 'succeeded', Bucket: 'b', Key: 'k', MD5Checksum: 'm' },
        { TaskExecutionStatus: 'succeeded', Bucket: 'b2', Key: 'k2', MD5Checksum: 'm2' },
      ],
    };
    const keys = fetchResultKeysFromReport(report);
    assert.deepEqual(keys, [fsa.toUrl('s3://b/k'), fsa.toUrl('s3://b2/k2')]);
  });

  it('returns all keys and logs a warning if any result is not succeeded', (t) => {
    const warnStub = t.mock.method(logger, 'warn');
    const report = {
      Results: [
        { TaskExecutionStatus: 'succeeded', Bucket: 'b', Key: 'k', MD5Checksum: 'm' },
        { TaskExecutionStatus: 'failed', Bucket: 'b', Key: 'k2', MD5Checksum: 'm' },
        { TaskExecutionStatus: 'succeeded', Bucket: 'b2', Key: 'k3', MD5Checksum: 'm2' },
      ],
    };
    const keys = fetchResultKeysFromReport(report);
    assert.deepEqual(keys, [fsa.toUrl('s3://b/k'), fsa.toUrl('s3://b/k2'), fsa.toUrl('s3://b2/k3')]);

    assert.equal(warnStub.mock.callCount(), 1);
    const opts = warnStub.mock.calls[0]?.arguments[0] as Record<string, string[]>;
    assert.deepEqual(opts['results'], ['s3://b/k2']);
  });
});

describe('fetchPendingRestoredObjectPaths', () => {
  it('returns Bucket/Key for successful requests', () => {
    const entries = [
      {
        Bucket: 'b',
        Key: 'k',
        VersionId: '',
        TaskStatus: '',
        ErrorCode: '',
        HTTPStatusCode: '',
        ResultMessage: 'Successful',
      },
    ];
    const files = fetchPendingRestoredObjectPaths(entries);
    assert.deepEqual(files, [{ Bucket: 'b', Key: 'k' }]);
  });

  it('throws if any request is not successful except RestoreAlreadyInProgress', () => {
    const entries = [
      {
        Bucket: 'b',
        Key: 'k',
        VersionId: '',
        TaskStatus: '',
        ErrorCode: '',
        HTTPStatusCode: '',
        ResultMessage: 'Successful',
      },
      {
        Bucket: 'b',
        Key: 'k-failed',
        VersionId: '',
        TaskStatus: 'failed',
        ErrorCode: 'InvalidObjectState',
        HTTPStatusCode: '403',
        ResultMessage: 'Object is not eligible for restore',
      },
      {
        Bucket: 'b',
        Key: 'k-in-progress',
        VersionId: '',
        TaskStatus: 'failed',
        ErrorCode: 'RestoreAlreadyInProgress',
        HTTPStatusCode: '409',
        ResultMessage: 'Object restore is already in progress (Service: Amazon S3; Status Code: 409)',
      },
      {
        Bucket: 'b',
        Key: 'k',
        VersionId: '',
        TaskStatus: '',
        ErrorCode: '',
        HTTPStatusCode: '',
        ResultMessage: 'Successful',
      },
    ];
    assert.throws(() => fetchPendingRestoredObjectPaths(entries), { message: /not successful: k-failed$/ });
  });

  it('treats RestoreAlreadyInProgress as successful and logs a warning', (t) => {
    const warnStub = t.mock.method(logger, 'warn');
    const entries = [
      {
        Bucket: 'b',
        Key: 'k',
        VersionId: '',
        TaskStatus: '',
        ErrorCode: '',
        HTTPStatusCode: '',
        ResultMessage: 'Successful',
      },
      {
        Bucket: 'b',
        Key: 'k2',
        VersionId: '',
        TaskStatus: 'failed',
        ErrorCode: 'RestoreAlreadyInProgress',
        HTTPStatusCode: '409',
        ResultMessage: 'Object restore is already in progress (Service: Amazon S3; Status Code: 409)',
      },
    ];
    assert.deepEqual(fetchPendingRestoredObjectPaths(entries), [
      { Bucket: 'b', Key: 'k' },
      { Bucket: 'b', Key: 'k2' },
    ]);

    assert.equal(warnStub.mock.callCount(), 1);
    const opts = warnStub.mock.calls[0]?.arguments[0] as Record<string, string[]>;
    assert.deepEqual(opts['keys'], ['k2']);
  });

  it('treats ResultMessage with trailing \\r as successful', () => {
    const entries = [
      {
        Bucket: 'b',
        Key: 'k',
        VersionId: '',
        TaskStatus: '',
        ErrorCode: '',
        HTTPStatusCode: '',
        ResultMessage: 'Successful\r',
      },
    ];
    assert.deepStrictEqual(fetchPendingRestoredObjectPaths(entries), [{ Bucket: 'b', Key: 'k' }]);
  });
});

describe('parseReportResult', () => {
  it('parses CSV string into ReportResult[]', () => {
    const csv = 'b,k,v,ts,hs,ec,Successful\nb2,k2,v2,ts2,hs2,ec2,Failed';
    const results = parseReportResult(csv);
    assert.deepStrictEqual(results, [
      {
        Bucket: 'b',
        Key: 'k',
        VersionId: 'v',
        TaskStatus: 'ts',
        HTTPStatusCode: 'hs',
        ErrorCode: 'ec',
        ResultMessage: 'Successful',
      },
      {
        Bucket: 'b2',
        Key: 'k2',
        VersionId: 'v2',
        TaskStatus: 'ts2',
        HTTPStatusCode: 'hs2',
        ErrorCode: 'ec2',
        ResultMessage: 'Failed',
      },
    ]);
  });
});

const $metadata = { httpStatusCode: 200, requestId: '', extendedRequestId: '', cfId: '' };

describe('isRestoreCompleted', () => {
  it('returns true if Restore is ongoing-request="false"', () => {
    const output: HeadObjectCommandOutput = {
      Restore: 'ongoing-request="false", expiry-date="Sat, 16 Aug 2025 00:00:00 GMT"',
      $metadata,
    };
    assert.strictEqual(isRestoreCompleted(output), true);
  });

  it('returns false if Restore is ongoing-request="true"', () => {
    assert.strictEqual(isRestoreCompleted({ Restore: 'ongoing-request="true"', $metadata }), false);
  });

  it('throws if Restore is undefined', () => {
    assert.throws(() => isRestoreCompleted({ $metadata }), /undefined/);
  });
});

describe('sendHeadObject', () => {
  const url = fsa.toUrl('s3://bucket/key');

  function mockFs(send: (cmd: HeadObjectCommand) => Promise<unknown>): FsAwsS3 {
    return { s3: { send }, name: 's3' } as unknown as FsAwsS3;
  }

  it('returns the Restore header from the head output', async () => {
    const fs = mockFs((cmd) => {
      assert.deepEqual(cmd.input, { Bucket: 'bucket', Key: 'key', RequestPayer: undefined });
      return Promise.resolve({ Restore: 'ongoing-request="false"', $metadata });
    });
    const output = await sendHeadObject(fs, url, 'bucket', 'key');
    assert.strictEqual(isRestoreCompleted(output), true);
  });

  it('returns no Restore when the header is absent', async () => {
    const output = await sendHeadObject(
      mockFs(() => Promise.resolve({ $metadata })),
      url,
      'bucket',
      'key',
    );
    assert.strictEqual(output.Restore, undefined);
  });

  it('retries with the role-config file system on 403', async () => {
    const roleFs = mockFs(() => Promise.resolve({ Restore: 'ongoing-request="true"', $metadata }));
    const fs = mockFs(() =>
      Promise.reject(Object.assign(new Error('Forbidden'), { $metadata: { httpStatusCode: 403 } })),
    );
    fs.credentials = { find: () => Promise.resolve(roleFs) } as unknown as AwsS3CredentialProvider;
    const output = await sendHeadObject(fs, url, 'bucket', 'key');
    assert.strictEqual(isRestoreCompleted(output), false);
  });

  it('throws on 403 when no credentials match', async () => {
    const fs = mockFs(() =>
      Promise.reject(Object.assign(new Error('Forbidden'), { $metadata: { httpStatusCode: 403 } })),
    );
    fs.credentials = { find: () => Promise.resolve(null) } as unknown as AwsS3CredentialProvider;
    await assert.rejects(sendHeadObject(fs, url, 'bucket', 'key'), /Forbidden/);
  });
});

describe('decodeFormUrlEncoded', () => {
  it('should decode a standard URL-encoded string', () => {
    assert.strictEqual(decodeFormUrlEncoded('hello%20world'), 'hello world');
  });

  it('should decode plus signs as spaces', () => {
    assert.strictEqual(decodeFormUrlEncoded('hello+world'), 'hello world');
  });

  it('should decode mixed encoding', () => {
    assert.strictEqual(decodeFormUrlEncoded('file%2Bname+with+spaces%21'), 'file+name with spaces!');
  });

  it('should return the same string if no encoding is present', () => {
    assert.strictEqual(decodeFormUrlEncoded('plainstring'), 'plainstring');
  });

  it('should decode complex encoded strings', () => {
    assert.strictEqual(
      decodeFormUrlEncoded('%2Fpath%2Fto%2Bfile+with+spaces%2Band%2Bplus'),
      '/path/to+file with spaces+and+plus',
    );
  });
});
