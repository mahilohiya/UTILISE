import DashboardLayout from "@/components/DashboardLayout";
import { AnalyticsCharts } from "@/components/AnalyticsCharts";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { getLibraryAnalytics } from "@/lib/services/analytics";
import {
  BookOpen,
  Users,
  AlertTriangle,
  DollarSign,
  TrendingUp,
  PackagePlus,
  AlertCircle,
} from "lucide-react";
import { runFineCalculationJob } from "@/app/actions/book";

export default async function AdminDashboard() {
  const session = await auth();

  const [analytics, unread] = await Promise.all([
    getLibraryAnalytics(prisma, session?.user),
    prisma.notification.count({
      where: { userId: session!.user.id, read: false },
    }),
  ]);

  const {
    kpis,
    mostBorrowedBooks,
    semesterDemand,
    borrowingTrends,
    lowStockBooks,
    procurementSuggestions,
  } = analytics;

  return (
    <DashboardLayout
      role="ADMIN"
      userName={session!.user.name}
      unreadCount={unread}
    >
      <div className="max-w-6xl">
        <h1 className="text-2xl font-serif font-bold text-slate-800 mb-1">
          Admin Analytics & Operations
        </h1>
        <p className="text-slate-500 mb-8">
          Real-time circulation metrics, semester demand, low-stock alerts, and procurement insights.
        </p>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-10">
          <KPICard
            icon={<BookOpen className="h-5 w-5 text-blue-600" />}
            label="Total Copies"
            value={kpis.totalCopies.toLocaleString()}
            bg="bg-blue-50"
          />
          <KPICard
            icon={<Users className="h-5 w-5 text-emerald-600" />}
            label="Students"
            value={kpis.totalStudents.toLocaleString()}
            bg="bg-emerald-50"
          />
          <KPICard
            icon={<AlertTriangle className="h-5 w-5 text-amber-600" />}
            label={`Active Issues (${kpis.overdueIssues} overdue)`}
            value={kpis.activeIssues.toLocaleString()}
            bg="bg-amber-50"
          />
          <KPICard
            icon={<DollarSign className="h-5 w-5 text-red-600" />}
            label="Unpaid Fines"
            value={`₹${kpis.unpaidFines.toFixed(0)}`}
            bg="bg-red-50"
          />
        </div>

        <AnalyticsCharts
          semesterDemand={semesterDemand}
          borrowingTrends={borrowingTrends}
        />

        <div className="grid lg:grid-cols-2 gap-8 mb-10">
          <section className="bg-white rounded-xl border p-6">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-secondary" /> Most-Borrowed Books
            </h2>
            {mostBorrowedBooks.length === 0 ? (
              <p className="text-sm text-slate-500">No borrowing records yet.</p>
            ) : (
              <div className="space-y-3">
                {mostBorrowedBooks.map((book, idx) => (
                  <div
                    key={book.bookId}
                    className="flex items-center gap-3 py-1.5 border-b last:border-0"
                  >
                    <span
                      className={`text-sm font-bold w-7 ${
                        idx === 0 ? "text-secondary" : "text-slate-400"
                      }`}
                    >
                      #{idx + 1}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="font-serif font-medium truncate">
                        {book.title}
                      </p>
                      <p className="text-xs text-slate-400">
                        {book.departmentCode} • {book.availableCopies}/
                        {book.totalCopies} available
                      </p>
                    </div>
                    <span className="text-sm font-semibold text-slate-700">
                      {book.borrowCount} issues
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white rounded-xl border p-6">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-amber-600" /> Low-Stock Books
            </h2>
            {lowStockBooks.length === 0 ? (
              <p className="text-sm text-slate-500">All titles have healthy stock.</p>
            ) : (
              <div className="space-y-3">
                {lowStockBooks.map((b) => (
                  <div
                    key={b.bookId}
                    className="flex items-center justify-between py-1.5 border-b last:border-0"
                  >
                    <div className="min-w-0 pr-3">
                      <p className="font-serif font-medium truncate">{b.title}</p>
                      <p className="text-xs text-slate-400">{b.author}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                          b.availableCopies === 0
                            ? "bg-red-100 text-red-700"
                            : "bg-amber-100 text-amber-700"
                        }`}
                      >
                        {b.availableCopies}/{b.totalCopies} left
                      </span>
                      {b.pendingReservations > 0 && (
                        <p className="text-xs text-slate-500 mt-0.5">
                          {b.pendingReservations} queued
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <section className="bg-white rounded-xl border p-6 mb-10">
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <PackagePlus className="h-5 w-5 text-primary" /> Book Procurement Suggestions
          </h2>
          {procurementSuggestions.length === 0 ? (
            <p className="text-sm text-slate-500">
              No procurement actions needed right now.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Title</th>
                    <th className="px-4 py-2.5">Author</th>
                    <th className="px-4 py-2.5">Rationale</th>
                    <th className="px-4 py-2.5 text-right">Recommended Copies</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {procurementSuggestions.map((s, idx) => (
                    <tr key={`${s.bookId ?? s.title}-${idx}`}>
                      <td className="px-4 py-3 font-serif font-medium">{s.title}</td>
                      <td className="px-4 py-3 text-slate-500">{s.author}</td>
                      <td className="px-4 py-3 text-slate-600">{s.reason}</td>
                      <td className="px-4 py-3 text-right font-semibold text-primary">
                        +{s.recommendedCopies}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <form action={runFineCalculationJob} className="bg-white rounded-xl border p-6">
          <h2 className="font-semibold mb-2">Automation Jobs</h2>
          <p className="text-sm text-slate-500 mb-4">
            Background jobs run automatically via Redis + BullMQ workers. You can also trigger fine processing manually here.
          </p>
          <button
            type="submit"
            className="bg-primary text-white px-5 py-2 rounded-lg text-sm font-medium"
          >
            Run Fine Calculation
          </button>
        </form>
      </div>
    </DashboardLayout>
  );
}

function KPICard({
  icon,
  label,
  value,
  bg,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  bg: string;
}) {
  return (
    <div className="bg-white rounded-xl border p-5">
      <div className={`p-2.5 rounded-lg ${bg} inline-block mb-3`}>{icon}</div>
      <p className="text-2xl font-bold">{value}</p>
      <p className="text-sm text-slate-500">{label}</p>
    </div>
  );
}
