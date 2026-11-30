"use client";

import { signIn } from "next-auth/react";
import { useState } from "react";
import Link from "next/link";
import { BookOpen, Loader2 } from "lucide-react";

const DEMO_ACCOUNTS = [
  { label: "Student", email: "student@msrit.edu" },
  { label: "Faculty", email: "faculty@msrit.edu" },
  { label: "Librarian", email: "librarian@msrit.edu" },
  { label: "Admin", email: "admin@msrit.edu" },
];

export default function LoginPage() {
  const [email, setEmail] = useState("student@msrit.edu");
  const [password, setPassword] = useState("password123");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");

    try {
      const result = await signIn("credentials", {
        email: email.trim().toLowerCase(),
        password,
        redirect: false,
      });

      setLoading(false);
      if (result?.error) {
        setError(
          result.error === "CredentialsSignin"
            ? "Invalid email or password."
            : result.error
        );
        return;
      }
      window.location.href = "/dashboard";
    } catch {
      setLoading(false);
      setError("Unable to sign in. Please try again.");
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary/5 via-slate-50 to-secondary/10 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-2 text-primary">
            <BookOpen className="h-10 w-10" />
            <span className="text-3xl font-serif font-bold">RAMS</span>
          </Link>
          <p className="text-slate-500 mt-2">Sign in with your MSRIT account</p>
        </div>

        <form onSubmit={handleSubmit} className="bg-white rounded-2xl shadow-lg border border-slate-100 p-8 space-y-5">
          {error && (
            <div className="bg-red-50 text-red-700 text-sm px-4 py-3 rounded-lg">{error}</div>
          )}

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-4 py-3 rounded-lg border border-slate-200 focus:ring-2 focus:ring-primary/50 focus:border-primary outline-none"
              placeholder="you@msrit.edu"
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-4 py-3 rounded-lg border border-slate-200 focus:ring-2 focus:ring-primary/50 focus:border-primary outline-none"
              required
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-primary text-white py-3 rounded-lg font-medium hover:bg-primary/90 transition-colors flex items-center justify-center gap-2"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            Sign In
          </button>

          <div className="text-xs text-slate-500 border-t pt-4 space-y-2">
            <p className="font-medium">Demo accounts (password: <code className="bg-slate-100 px-1.5 py-0.5 rounded">password123</code>):</p>
            <div className="grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword("password123");
                    setError("");
                  }}
                  className="text-left px-2.5 py-1.5 rounded-md border border-slate-200 hover:border-primary hover:bg-primary/5 transition-colors"
                >
                  <span className="block font-medium text-slate-700">{acc.label}</span>
                  <span className="block text-[11px] text-slate-400 truncate">{acc.email}</span>
                </button>
              ))}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
