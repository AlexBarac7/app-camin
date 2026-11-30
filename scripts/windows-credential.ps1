$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class AppCaminCredential {
    private const uint Generic = 1;
    private const uint PersistOnThisComputer = 2;
    private const int NotFound = 1168;
    private const int MaxBlobSize = 2560;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Credential {
        public uint Flags;
        public uint Type;
        public string TargetName;
        public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern bool WriteCredential(ref Credential credential, uint flags);

    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern bool ReadCredential(string target, uint type, uint flags, out IntPtr credential);

    [DllImport("advapi32.dll")]
    private static extern void CredFree(IntPtr credential);

    public static void Save(string target, byte[] value) {
        if (value.Length > MaxBlobSize) throw new ArgumentException("Credential exceeds Windows size limit.");
        var blob = GCHandle.Alloc(value, GCHandleType.Pinned);
        try {
            var credential = new Credential {
                Type = Generic,
                TargetName = target,
                UserName = "app-camin",
                CredentialBlobSize = (uint)value.Length,
                CredentialBlob = blob.AddrOfPinnedObject(),
                Persist = PersistOnThisComputer
            };
            if (!WriteCredential(ref credential, 0)) throw new Win32Exception(Marshal.GetLastWin32Error());
        } finally {
            Array.Clear(value, 0, value.Length);
            blob.Free();
        }
    }

    public static byte[] Read(string target) {
        IntPtr entry;
        if (!ReadCredential(target, Generic, 0, out entry)) {
            int error = Marshal.GetLastWin32Error();
            if (error == NotFound) return null;
            throw new Win32Exception(error);
        }
        try {
            var credential = (Credential)Marshal.PtrToStructure(entry, typeof(Credential));
            var value = new byte[credential.CredentialBlobSize];
            Marshal.Copy(credential.CredentialBlob, value, 0, value.Length);
            return value;
        } finally {
            CredFree(entry);
        }
    }
}
'@

if ($action -eq 'save') {
    [AppCaminCredential]::Save($target, [Convert]::FromBase64String([Console]::In.ReadToEnd()))
} else {
    $value = [AppCaminCredential]::Read($target)
    if ($null -eq $value) { exit 4 }
    try {
        [Console]::Write([Convert]::ToBase64String($value))
    } finally {
        [Array]::Clear($value, 0, $value.Length)
    }
}
