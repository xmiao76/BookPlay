import { BrowserRouter, Route, Routes } from "react-router";
import { AuthProvider, RequireAdmin, RequireAuth, SessionReady } from "./lib/auth";
import { AdminPage } from "./pages/AdminPage";
import { BookPage } from "./pages/BookPage";
import { LeaderboardPage } from "./pages/LeaderboardPage";
import { LibraryPage } from "./pages/LibraryPage";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { PlayPage } from "./pages/PlayPage";

/**
 * The library, book pages and leaderboard are public, so visitors can browse
 * before they sign in. Reading a story and the admin page need an account.
 */
export default function App() {
	return (
		<BrowserRouter>
			<AuthProvider>
				<Routes>
					<Route path="/login" element={<LoginPage />} />
					<Route element={<SessionReady />}>
						<Route path="/" element={<LibraryPage />} />
						<Route path="/books/:id" element={<BookPage />} />
						<Route path="/leaderboard" element={<LeaderboardPage />} />
						<Route element={<RequireAuth />}>
							<Route path="/play/:id" element={<PlayPage />} />
							<Route element={<RequireAdmin />}>
								<Route path="/admin" element={<AdminPage />} />
							</Route>
						</Route>
					</Route>
					<Route path="*" element={<NotFoundPage />} />
				</Routes>
			</AuthProvider>
		</BrowserRouter>
	);
}
