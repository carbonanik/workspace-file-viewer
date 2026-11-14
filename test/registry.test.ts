import assert from 'node:assert/strict';
import test from 'node:test';
import {AdapterRegistry} from '../src/core/registry';
import {extensionOf,previewLimit} from '../src/core/types';
test('case insensitive extensions',()=>{assert.equal(extensionOf('/some/File.XLSX'),'.xlsx');assert.equal(extensionOf('no-extension'),'');});
test('register and detect adapter',()=>{const registry=new AdapterRegistry();const adapter={extensions:['.xyz'],parse:async()=>({kind:'document' as const,title:'',format:''})};registry.register(adapter);assert.equal(registry.find('TEST.XYZ'),adapter);assert.equal(registry.find('test.foo'),undefined);assert.throws(()=>registry.register(adapter),/Duplicate/);});
test('limits reject oversized files',()=>{assert.doesNotThrow(()=>previewLimit(1024*1024,1));assert.throws(()=>previewLimit(1024*1024+1,1),/limit/);});
